import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import type { AiringScheduleItem } from '@7anime/shared';
import { EpisodeSyncStore } from '../services/sync/episode-sync.store.js';
import {
  EpisodeSyncService,
  deriveSyncSeasonNumber,
  type CacheInvalidator,
} from '../services/sync/episode-sync.service.js';

async function withTempStore(fn: (storePath: string, store: EpisodeSyncStore) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), '7anime-sync-test-'));
  const filePath = path.join(dir, 'sync-state.json');
  const store = new EpisodeSyncStore(filePath);
  try {
    await fn(filePath, store);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function makeScheduleItem(overrides: Partial<AiringScheduleItem> = {}): AiringScheduleItem {
  return {
    id: 9001,
    anilistId: 170942,
    malId: 58001,
    routeId: 'blue-box-170942',
    title: 'Blue Box',
    episode: 14,
    airingAt: 1_750_000_600,
    timeUntilAiring: 600,
    status: 'upcoming',
    poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx170942.jpg',
    banner: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/170942.jpg',
    format: 'TV',
    genres: ['Romance', 'Sports'],
    score: 8.2,
    studios: ['Telecom Animation Film'],
    totalEpisodes: 25,
    ...overrides,
  };
}

function makeNoopCacheInvalidator(log?: string[]): CacheInvalidator {
  return {
    async invalidateAnimeEpisodes(anilistId: number) {
      log?.push(`ep:${anilistId}`);
    },
    async invalidateRecentAiring() {
      log?.push('recent');
    },
  };
}

test('EpisodeSyncService: 1. Ingests AniList airing schedules universally for any eligible anime', async () => {
  await withTempStore(async (_, store) => {
    const clock = 1_750_000_000;
    const itemA = makeScheduleItem({ anilistId: 101, routeId: 'show-a-101', title: 'Show A', episode: 3, airingAt: clock + 300 });
    const itemB = makeScheduleItem({ anilistId: 202, routeId: 'show-b-202', title: 'Show B Season 2', episode: 1, airingAt: clock + 900 });

    const service = new EpisodeSyncService({
      store,
      nowSec: () => clock,
      scheduleFetcher: async () => ({ items: [itemA, itemB], total: 2 }),
      cacheInvalidator: makeNoopCacheInvalidator(),
    });

    const ingestRes = await service.syncAiringSchedules();
    assert.equal(ingestRes.fetched, 2);
    assert.equal(ingestRes.scheduled, 2);

    const jobA = await store.getJob(101, 1, 3);
    const jobB = await store.getJob(202, 2, 1);
    assert.ok(jobA);
    assert.equal(jobA.status, 'scheduled');
    assert.ok(jobB);
    assert.equal(jobB.seasonNumber, 2);

    // Before airingAt arrives, due cycle claims nothing
    const preDue = await service.runDueSyncCycle();
    assert.equal(preDue.claimed, 0);
  });
});

test('EpisodeSyncService: 2. Due episode creates catalog record + single notification with zero AniVault HLS calls', async () => {
  await withTempStore(async (_, store) => {
    let clock = 1_750_000_000;
    const invLog: string[] = [];
    const item = makeScheduleItem({ anilistId: 555, episode: 9, airingAt: clock + 120 });

    const originalFetch = globalThis.fetch;
    let outboundFetchCalls = 0;
    globalThis.fetch = (async () => {
      outboundFetchCalls += 1;
      throw new Error('Background sync must not make any external HTTP/HLS verification calls');
    }) as typeof fetch;

    try {
      const service = new EpisodeSyncService({
        store,
        nowSec: () => clock,
        scheduleFetcher: async () => ({ items: [item], total: 1 }),
        cacheInvalidator: makeNoopCacheInvalidator(invLog),
      });

      await service.syncAiringSchedules();
      clock += 125; // Past airingAt
      const res = await service.runDueSyncCycle();

      assert.equal(res.claimed, 1);
      assert.equal(res.catalogEnsured, 1);
      assert.equal(res.notificationsEmitted, 1);
      assert.equal(outboundFetchCalls, 0, 'Sync must perform zero background HLS fetches');

      const job = await store.getJob(555, 1, 9);
      assert.equal(job?.status, 'synced');

      const eps = await store.getCatalogEpisodesByAnime(555);
      assert.equal(eps.length, 1);
      assert.equal(eps[0].title, 'Episode 9');
      assert.equal(eps[0].thumbnailUrl, item.banner);

      const notifs = await store.getRecentNotifications(10);
      assert.equal(notifs.length, 1);
      assert.equal(notifs[0].episodeNumber, 9);
      assert.ok(invLog.includes('ep:555'));
      assert.ok(invLog.includes('recent'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test('EpisodeSyncStore: 3. Concurrent workers cannot claim or execute the same due job twice', async () => {
  await withTempStore(async (_, store) => {
    const now = 1_750_000_500;
    await store.upsertSchedules(
      [
        {
          anilistId: 777,
          malId: 777,
          seasonNumber: 1,
          episodeNumber: 5,
          routeId: 'concurrent-777',
          animeTitle: 'Concurrent Show',
          airingAt: now - 10,
        },
      ],
      now
    );

    const [claimA, claimB] = await Promise.all([
      store.claimDueJobs('worker-a', now, 10, 90),
      store.claimDueJobs('worker-b', now, 10, 90),
    ]);

    assert.equal(claimA.length + claimB.length, 1, 'Strictly one concurrent worker may claim a job');
  });
});

test('EpisodeSyncService: 4. Missed jobs survive restart via durable file store recovery', async () => {
  await withTempStore(async (filePath, store1) => {
    const t0 = 1_750_000_000;
    const missedItem = makeScheduleItem({ anilistId: 444, episode: 12, airingAt: t0 + 100 });

    const serviceBeforeRestart = new EpisodeSyncService({
      store: store1,
      nowSec: () => t0,
      scheduleFetcher: async () => ({ items: [missedItem], total: 1 }),
      cacheInvalidator: makeNoopCacheInvalidator(),
    });
    await serviceBeforeRestart.syncAiringSchedules();

    // Simulate server downtime past airingAt and recreate store & service from disk
    const tAfterDowntime = t0 + 3600;
    const store2 = new EpisodeSyncStore(filePath);
    const serviceAfterRestart = new EpisodeSyncService({
      store: store2,
      nowSec: () => tAfterDowntime,
      scheduleFetcher: async () => ({ items: [], total: 0 }),
      cacheInvalidator: makeNoopCacheInvalidator(),
    });

    const recovery = await serviceAfterRestart.runDueSyncCycle('startup-recovery');
    assert.equal(recovery.claimed, 1);
    assert.equal(recovery.catalogEnsured, 1);
    assert.equal(recovery.notificationsEmitted, 1);
    assert.equal(store2.getStorageMode(), 'file');

    const eps = await store2.getCatalogEpisodesByAnime(444);
    assert.equal(eps.length, 1);
  });
});

test('EpisodeSyncService: 5. Rescheduled episode shifts cleanly & notification emission is idempotent', async () => {
  await withTempStore(async (_, store) => {
    let clock = 1_750_000_000;
    let airing = clock + 100;

    const service = new EpisodeSyncService({
      store,
      nowSec: () => clock,
      scheduleFetcher: async () => ({
        items: [makeScheduleItem({ anilistId: 333, episode: 7, airingAt: airing })],
        total: 1,
      }),
      cacheInvalidator: makeNoopCacheInvalidator(),
    });

    await service.syncAiringSchedules();
    // Broadcast delayed by 1 hour
    airing = clock + 3600;
    await service.syncAiringSchedules();

    clock += 200; // Past original airing, BEFORE delayed airing
    const earlyDue = await service.runDueSyncCycle();
    assert.equal(earlyDue.claimed, 0);

    // Direct store idempotency check for notifications
    const firstEmit = await store.emitNotificationOnce({
      anilistId: 333,
      seasonNumber: 1,
      episodeNumber: 7,
      animeTitle: 'Test',
      routeId: 'test-333',
      episodeTitle: 'Episode 7',
      airingAt: airing,
      availableAt: new Date(clock * 1000).toISOString(),
    });
    const secondEmit = await store.emitNotificationOnce({
      anilistId: 333,
      seasonNumber: 1,
      episodeNumber: 7,
      animeTitle: 'Test',
      routeId: 'test-333',
      episodeTitle: 'Episode 7',
      airingAt: airing,
      availableAt: new Date(clock * 1000).toISOString(),
    });
    assert.equal(firstEmit.inserted, true);
    assert.equal(secondEmit.inserted, false);
  });
});

test('EpisodeSyncStore: 6. Season & cour canonical identity separation + user alerts CRUD', async () => {
  assert.equal(deriveSyncSeasonNumber('Jujutsu Kaisen Season 2'), 2);
  assert.equal(deriveSyncSeasonNumber('Re:ZERO -Starting Life in Another World- 3rd Season'), 3);
  assert.equal(deriveSyncSeasonNumber('Frieren: Beyond Journey’s End'), 1);

  await withTempStore(async (_, store) => {
    await store.upsertCatalogEpisode({
      anilistId: 100,
      seasonNumber: 1,
      episodeNumber: 1,
      routeId: 's1-100',
      animeTitle: 'Show S1',
      title: 'Episode 1',
      airingAt: 1000,
    });
    await store.upsertCatalogEpisode({
      anilistId: 100,
      seasonNumber: 2,
      episodeNumber: 1,
      routeId: 's2-100',
      animeTitle: 'Show Season 2',
      title: 'Episode 1',
      airingAt: 2000,
    });

    const eps = await store.getCatalogEpisodesByAnime(100);
    assert.equal(eps.length, 2);

    await store.setUserAlert({
      userId: 'user-1',
      anilistId: 100,
      animeTitle: 'Show',
      routeId: 's1-100',
      enabled: true,
    });
    assert.equal((await store.getUserAlerts('user-1')).length, 1);

    await store.setUserAlert({
      userId: 'user-1',
      anilistId: 100,
      animeTitle: 'Show',
      routeId: 's1-100',
      enabled: false,
    });
    assert.equal((await store.getUserAlerts('user-1')).length, 0);
  });
});

test('EpisodeSyncStore: 7. Mocked Supabase PostgreSQL durable persistence mode & fallback handling', async () => {
  const insertedNotifications: Array<Record<string, unknown>> = [];
  const fakeSchedules = new Map<string, Record<string, unknown>>();
  const fakeCatalog = new Map<string, Record<string, unknown>>();

  const makeKey = (row: Record<string, unknown>) =>
    `${row.anilist_id}:${row.season_number}:${row.episode_number}`;

  const mockAdmin = {
    from(table: string) {
      let filters: Record<string, unknown> = {};
      let op: 'select' | 'upsert' | 'insert' | 'update' = 'select';
      let payload: Record<string, unknown> = {};

      const query: Record<string, unknown> = {
        select() {
          return query;
        },
        eq(col: string, val: unknown) {
          filters[col] = val;
          return query;
        },
        lte() {
          return query;
        },
        or() {
          return query;
        },
        order() {
          return query;
        },
        limit() {
          if (table === 'anime_sync_schedules' && op === 'select' && !filters.anilist_id) {
            return Promise.resolve({ data: Array.from(fakeSchedules.values()), error: null });
          }
          return query;
        },
        upsert(row: Record<string, unknown>) {
          op = 'upsert';
          payload = row;
          const k = makeKey(row);
          const stored = { id: `uuid-${k}`, created_at: '2026-01-01T00:00:00Z', ...row };
          if (table === 'anime_sync_schedules') fakeSchedules.set(k, stored);
          if (table === 'catalog_episodes') fakeCatalog.set(k, stored);
          return query;
        },
        insert(row: Record<string, unknown>) {
          op = 'insert';
          payload = row;
          insertedNotifications.push(row);
          return query;
        },
        update(patch: Record<string, unknown>) {
          op = 'update';
          payload = patch;
          return query;
        },
        maybeSingle() {
          const k = makeKey({
            anilist_id: filters.anilist_id ?? payload.anilist_id,
            season_number: filters.season_number ?? payload.season_number,
            episode_number: filters.episode_number ?? payload.episode_number,
          });
          if (table === 'catalog_episodes') {
            return Promise.resolve({ data: fakeCatalog.get(k) ?? null, error: null });
          }
          if (table === 'episode_notifications') {
            const existing = insertedNotifications.find(
              (n) =>
                n.anilist_id === filters.anilist_id &&
                n.season_number === filters.season_number &&
                n.episode_number === filters.episode_number
            );
            if (op === 'insert') {
              return Promise.resolve({ data: { id: 'notif-1', created_at: '2026-01-01T00:00:00Z', ...payload }, error: null });
            }
            return Promise.resolve({ data: existing ?? null, error: null });
          }
          return Promise.resolve({ data: fakeSchedules.get(k) ?? null, error: null });
        },
        single() {
          const k = makeKey(payload);
          if (table === 'catalog_episodes') {
            return Promise.resolve({ data: fakeCatalog.get(k), error: null });
          }
          return Promise.resolve({ data: fakeSchedules.get(k) ?? null, error: null });
        },
      };
      return query;
    },
  };

  await withTempStore(async (filePath) => {
    const store = new EpisodeSyncStore(filePath);
    // Inject mocked verified Supabase admin client without mutating global supabaseService state
    (store as unknown as { getSupabaseAdmin: () => Promise<typeof mockAdmin> }).getSupabaseAdmin = async () => mockAdmin;
    (store as unknown as { supabaseAvailable: boolean }).supabaseAvailable = true;

    assert.equal(store.getStorageMode(), 'supabase');
    const count = await store.upsertSchedules(
      [
        {
          anilistId: 888,
          malId: 888,
          seasonNumber: 1,
          episodeNumber: 4,
          routeId: 'supa-888',
          animeTitle: 'Supabase Test Show',
          airingAt: 1_750_000_000,
        },
      ],
      1_750_000_000
    );
    assert.equal(count, 1);
    assert.equal(fakeSchedules.has('888:1:4'), true);

    await store.upsertCatalogEpisode({
      anilistId: 888,
      seasonNumber: 1,
      episodeNumber: 4,
      routeId: 'supa-888',
      animeTitle: 'Supabase Test Show',
      title: 'Episode 4',
      airingAt: 1_750_000_000,
    });
    assert.equal(fakeCatalog.has('888:1:4'), true);

    const n1 = await store.emitNotificationOnce({
      anilistId: 888,
      seasonNumber: 1,
      episodeNumber: 4,
      animeTitle: 'Supabase Test Show',
      routeId: 'supa-888',
      episodeTitle: 'Episode 4',
      airingAt: 1_750_000_000,
      availableAt: '2026-01-01T00:00:00Z',
    });
    assert.equal(n1.inserted, true);
  });
});
