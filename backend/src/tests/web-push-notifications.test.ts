import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { AiringScheduleItem, EpisodeNotificationItem, WebPushNotificationPayload } from '@7anime/shared';
import { EpisodeSyncStore } from '../services/sync/episode-sync.store.js';
import { EpisodeSyncService, type CacheInvalidator } from '../services/sync/episode-sync.service.js';
import {
  makeWebPushDedupeKey,
  type ClaimedWebPushDelivery,
  type IPushNotificationStore,
  type IWebPushSender,
  type NotificationDeliveryRecord,
  type PushPersistenceStatus,
  type PushSubscriptionRecord,
  type UpsertPushSubscriptionInput,
  type WebPushSendOutcome,
} from '../services/notifications/notification.types.js';
import { NotificationDispatcherService } from '../services/notifications/notification-dispatcher.service.js';
import { WebPushService } from '../services/notifications/web-push.service.js';
import { SupabasePushNotificationStore } from '../services/notifications/push-notification.store.js';
import {
  NotificationController,
  validatePushSubscriptionInput,
} from '../controllers/notification.controller.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATION_SQL_PATH = path.resolve(__dirname, '../db/push-notifications-migration.sql');

/**
 * In-memory PostgreSQL/RPC behavioral harness for unit testing ONLY.
 * Mirrors the exact SQL semantics of:
 * - public.enqueue_web_push_deliveries (snapshot-gated event-time outbox)
 * - AFTER INSERT ON public.episode_notifications trigger
 * - public.reconcile_recent_web_push_deliveries (updated_at & enabled_updated_at guards)
 * - public.claim_due_web_push_deliveries (lock_token fencing, claim_count, attempts unchanged on claim)
 * - public.renew_web_push_delivery_lease & conditional completion RPCs
 *
 * NOTE: This does NOT execute SQL on a live Supabase cluster; see SQL static checks below and
 * manual verification checklist for PostgreSQL integration verification.
 */
class MockPostgresPushStore implements IPushNotificationStore {
  public subscriptions = new Map<string, PushSubscriptionRecord>();
  public deliveries = new Map<string, NotificationDeliveryRecord>();
  public episodeNotifications = new Map<string, EpisodeNotificationItem>();
  public dispatchSnapshots = new Map<string, { notificationId: string; enqueuedCount: number }>();
  public userAlerts = new Map<
    string,
    { userId: string; anilistId: number; enabled: boolean; createdAt: string; updatedAt: string }
  >();
  public nowMs = () => Date.now();
  public shouldThrowOnEnqueue = false;
  public simulateTriggerOnInsert = true;
  public simulateTriggerFailure = false;
  public triggerWarnings: string[] = [];

  public async checkPersistence(): Promise<PushPersistenceStatus> {
    return { available: true, reason: null };
  }

  public seedEpisodeNotification(notif: EpisodeNotificationItem): void {
    this.episodeNotifications.set(notif.id, notif);
    if (this.simulateTriggerOnInsert) {
      // Mirrors PL/pgSQL BEGIN ... EXCEPTION WHEN OTHERS subtransaction rollback semantics:
      // any error inside trigger enqueue rolls back snapshot & deliveries without aborting episode_notifications.
      const prevDeliveries = new Map(this.deliveries);
      const prevSnapshots = new Map(this.dispatchSnapshots);
      try {
        if (this.simulateTriggerFailure) {
          this.dispatchSnapshots.set(notif.id, { notificationId: notif.id, enqueuedCount: 0 });
          throw new Error('Simulated trigger enqueue failure');
        }
        this.enqueueInternal(notif.id, false);
      } catch (err) {
        this.deliveries = prevDeliveries;
        this.dispatchSnapshots = prevSnapshots;
        this.triggerWarnings.push(
          `[push_notifications] Non-fatal enqueue failure for notification_id=${notif.id}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }
  }

  public setAlert(
    userId: string,
    anilistId: number,
    enabled: boolean,
    timestamps?: { createdAt?: string; updatedAt?: string }
  ): void {
    const key = `${userId}:${anilistId}`;
    const existing = this.userAlerts.get(key);
    const defaultIso = new Date(this.nowMs() - 60_000).toISOString();
    this.userAlerts.set(key, {
      userId,
      anilistId,
      enabled,
      createdAt: timestamps?.createdAt ?? existing?.createdAt ?? defaultIso,
      updatedAt: timestamps?.updatedAt ?? new Date(this.nowMs()).toISOString(),
    });
  }

  public async upsertSubscription(input: UpsertPushSubscriptionInput): Promise<PushSubscriptionRecord> {
    const nowIso = new Date(this.nowMs()).toISOString();
    let existing: PushSubscriptionRecord | undefined;
    for (const sub of this.subscriptions.values()) {
      if (sub.endpoint === input.endpoint) {
        existing = sub;
        break;
      }
    }

    const enabledTransitioned = !existing || !existing.enabled;
    const record: PushSubscriptionRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      userId: input.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      platform: input.platform,
      userAgent: input.userAgent ?? null,
      deviceLabel: input.deviceLabel ?? null,
      enabled: true,
      enabledUpdatedAt: enabledTransitioned ? nowIso : (existing?.enabledUpdatedAt ?? nowIso),
      failCount: 0,
      lastSuccessAt: existing?.lastSuccessAt ?? null,
      lastError: null,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
    this.subscriptions.set(record.id, record);
    return { ...record };
  }

  public async listUserSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
    return Array.from(this.subscriptions.values())
      .filter((s) => s.userId === userId)
      .map((s) => ({ ...s }));
  }

  public async listEnabledUserSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
    return Array.from(this.subscriptions.values())
      .filter((s) => s.userId === userId && s.enabled)
      .map((s) => ({ ...s }));
  }

  public async deleteUserSubscription(userId: string, subscriptionId: string): Promise<boolean> {
    const existing = this.subscriptions.get(subscriptionId);
    if (!existing || existing.userId !== userId) {
      return false;
    }
    this.subscriptions.delete(subscriptionId);
    return true;
  }

  public async disableSubscription(subscriptionId: string, errorMessage: string): Promise<void> {
    const sub = this.subscriptions.get(subscriptionId);
    if (!sub) return;
    const nowIso = new Date(this.nowMs()).toISOString();
    if (sub.enabled) {
      sub.enabledUpdatedAt = nowIso;
    }
    sub.enabled = false;
    sub.lastError = errorMessage;
    sub.updatedAt = nowIso;
  }

  public async enqueueDeliveriesForNotification(notificationId: string): Promise<number> {
    if (this.shouldThrowOnEnqueue) {
      throw new Error('Simulated enqueue DB failure');
    }
    return this.enqueueInternal(notificationId, false);
  }

  public async reconcileRecentNotifications(lookbackHours = 24): Promise<number> {
    const cutoff = this.nowMs() - lookbackHours * 3600 * 1000;
    let total = 0;
    for (const en of this.episodeNotifications.values()) {
      if (Date.parse(en.createdAt) >= cutoff && !this.dispatchSnapshots.has(en.id)) {
        total += this.enqueueInternal(en.id, true);
      }
    }
    return total;
  }

  private enqueueInternal(notificationId: string, enforceHistoricalTimestamps: boolean): number {
    const en = this.episodeNotifications.get(notificationId);
    if (!en || this.dispatchSnapshots.has(notificationId)) {
      return 0;
    }

    // Atomically record event-time snapshot claim first
    this.dispatchSnapshots.set(notificationId, { notificationId, enqueuedCount: 0 });
    let inserted = 0;
    const nowIso = new Date(this.nowMs()).toISOString();

    for (const alert of this.userAlerts.values()) {
      if (!alert.enabled || alert.anilistId !== en.anilistId) continue;
      if (enforceHistoricalTimestamps && Date.parse(alert.updatedAt) > Date.parse(en.createdAt)) {
        continue;
      }

      for (const sub of this.subscriptions.values()) {
        if (!sub.enabled || sub.userId !== alert.userId) continue;
        if (enforceHistoricalTimestamps && Date.parse(sub.enabledUpdatedAt) > Date.parse(en.createdAt)) {
          continue;
        }

        const dedupeKey = makeWebPushDedupeKey(en.id, sub.id, 'web_push');
        if (Array.from(this.deliveries.values()).some((d) => d.dedupeKey === dedupeKey)) {
          continue;
        }

        const rec: NotificationDeliveryRecord = {
          id: crypto.randomUUID(),
          notificationId: en.id,
          userId: alert.userId,
          channel: 'web_push',
          targetId: sub.id,
          dedupeKey,
          status: 'pending',
          attempts: 0,
          claimCount: 0,
          providerStatus: null,
          sentAt: null,
          nextAttemptAt: nowIso,
          lockedUntil: null,
          lockedBy: null,
          lockToken: null,
          errorMessage: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        this.deliveries.set(rec.id, rec);
        inserted += 1;
      }
    }

    this.dispatchSnapshots.set(notificationId, { notificationId, enqueuedCount: inserted });
    return inserted;
  }

  public async claimDueDeliveries(
    workerId: string,
    batchLimit: number,
    leaseSeconds: number,
    maxClaims = 20
  ): Promise<ClaimedWebPushDelivery[]> {
    const now = this.nowMs();
    const nowIso = new Date(now).toISOString();
    const leaseUntilIso = new Date(now + Math.max(1, leaseSeconds) * 1000).toISOString();
    const claimed: ClaimedWebPushDelivery[] = [];

    // Retire poison crash-loop rows beyond maxClaims
    for (const d of this.deliveries.values()) {
      if (
        d.channel === 'web_push' &&
        d.status === 'pending' &&
        d.claimCount >= maxClaims &&
        (!d.lockedUntil || Date.parse(d.lockedUntil) < now)
      ) {
        d.status = 'failed';
        d.lockedBy = null;
        d.lockToken = null;
        d.lockedUntil = null;
        d.errorMessage = d.errorMessage ?? 'Exceeded maximum worker claim ceiling without completion.';
        d.updatedAt = nowIso;
      }
    }

    for (const d of this.deliveries.values()) {
      if (claimed.length >= batchLimit) break;
      if (d.channel !== 'web_push' || d.status !== 'pending') continue;
      if (Date.parse(d.nextAttemptAt) > now) continue;
      if (d.claimCount >= maxClaims) continue;
      if (d.lockedUntil && Date.parse(d.lockedUntil) >= now) continue;

      const lockToken = crypto.randomUUID();
      d.lockedBy = workerId;
      d.lockToken = lockToken;
      d.lockedUntil = leaseUntilIso;
      d.claimCount += 1; // NOT attempts!
      d.updatedAt = nowIso;

      const en = this.episodeNotifications.get(d.notificationId);
      if (!en) continue;
      const sub = d.targetId ? this.subscriptions.get(d.targetId) : undefined;

      claimed.push({
        deliveryId: d.id,
        notificationId: d.notificationId,
        userId: d.userId,
        targetId: d.targetId,
        dedupeKey: d.dedupeKey,
        attempts: d.attempts,
        claimCount: d.claimCount,
        lockToken,
        lockedUntil: leaseUntilIso,
        endpoint: sub?.endpoint ?? null,
        p256dh: sub?.p256dh ?? null,
        auth: sub?.auth ?? null,
        subscriptionEnabled: Boolean(sub?.enabled),
        anilistId: en.anilistId,
        seasonNumber: en.seasonNumber,
        episodeNumber: en.episodeNumber,
        animeTitle: en.animeTitle,
        routeId: en.routeId,
        episodeTitle: en.episodeTitle,
        posterUrl: en.posterUrl,
        thumbnailUrl: en.thumbnailUrl,
        airingAt: en.airingAt,
        availableAt: en.availableAt,
        createdAt: en.createdAt,
      });
    }

    return claimed;
  }

  public async renewDeliveryLease(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    leaseSeconds: number
  ): Promise<boolean> {
    const d = this.deliveries.get(deliveryId);
    const now = this.nowMs();
    if (
      !d ||
      d.status !== 'pending' ||
      d.lockedBy !== workerId ||
      d.lockToken !== lockToken ||
      !d.lockedUntil ||
      Date.parse(d.lockedUntil) < now
    ) {
      return false;
    }
    d.lockedUntil = new Date(now + Math.max(1, leaseSeconds) * 1000).toISOString();
    d.updatedAt = new Date(now).toISOString();
    return true;
  }

  private verifyLockOwnership(deliveryId: string, workerId: string, lockToken: string): NotificationDeliveryRecord | null {
    const d = this.deliveries.get(deliveryId);
    const now = this.nowMs();
    if (
      !d ||
      d.status !== 'pending' ||
      d.lockedBy !== workerId ||
      d.lockToken !== lockToken ||
      !d.lockedUntil ||
      Date.parse(d.lockedUntil) < now
    ) {
      return null;
    }
    return d;
  }

  public async markDeliverySent(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    subscriptionId: string | null,
    providerStatus: number,
    sentAtIso: string
  ): Promise<boolean> {
    const d = this.verifyLockOwnership(deliveryId, workerId, lockToken);
    if (!d) return false;

    d.status = 'sent';
    d.attempts += 1;
    d.providerStatus = providerStatus;
    d.sentAt = sentAtIso;
    d.lockedUntil = null;
    d.lockedBy = null;
    d.lockToken = null;
    d.errorMessage = null;
    d.updatedAt = new Date(this.nowMs()).toISOString();
    if (subscriptionId) {
      const sub = this.subscriptions.get(subscriptionId);
      if (sub) {
        sub.failCount = 0;
        sub.lastSuccessAt = sentAtIso;
        sub.lastError = null;
      }
    }
    return true;
  }

  public async markDeliveryRetry(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    providerStatus: number | null,
    errorMessage: string,
    nextAttemptAtIso: string,
    maxAttempts: number
  ): Promise<boolean> {
    const d = this.verifyLockOwnership(deliveryId, workerId, lockToken);
    if (!d) return false;

    d.attempts += 1;
    d.status = d.attempts >= maxAttempts ? 'failed' : 'pending';
    d.providerStatus = providerStatus;
    d.nextAttemptAt = nextAttemptAtIso;
    d.lockedUntil = null;
    d.lockedBy = null;
    d.lockToken = null;
    d.errorMessage = errorMessage;
    d.updatedAt = new Date(this.nowMs()).toISOString();
    return true;
  }

  public async markDeliveryFailed(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    providerStatus: number | null,
    errorMessage: string
  ): Promise<boolean> {
    const d = this.verifyLockOwnership(deliveryId, workerId, lockToken);
    if (!d) return false;

    d.attempts += 1;
    d.status = 'failed';
    d.providerStatus = providerStatus;
    d.lockedUntil = null;
    d.lockedBy = null;
    d.lockToken = null;
    d.errorMessage = errorMessage;
    d.updatedAt = new Date(this.nowMs()).toISOString();
    return true;
  }

  public async markDeliverySkippedGone(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    subscriptionId: string | null,
    providerStatus: number,
    errorMessage: string
  ): Promise<boolean> {
    const d = this.verifyLockOwnership(deliveryId, workerId, lockToken);
    if (!d) return false;

    const nowIso = new Date(this.nowMs()).toISOString();
    d.attempts += 1;
    d.status = 'skipped_gone';
    d.providerStatus = providerStatus;
    d.lockedUntil = null;
    d.lockedBy = null;
    d.lockToken = null;
    d.errorMessage = errorMessage;
    d.updatedAt = nowIso;

    if (subscriptionId) {
      const sub = this.subscriptions.get(subscriptionId);
      if (sub) {
        sub.enabled = false;
        sub.enabledUpdatedAt = nowIso;
        sub.failCount += 1;
        sub.lastError = errorMessage;
      }
    }
    return true;
  }
}

class MockWebPushSender implements IWebPushSender {
  public configured = true;
  public requestTimeoutMs = 15_000;
  public calls: Array<{ endpoint: string; payload: WebPushNotificationPayload }> = [];
  public handler: (endpoint: string, payload: WebPushNotificationPayload) => Promise<WebPushSendOutcome> =
    async () => ({ kind: 'sent', statusCode: 201 });

  public isConfigured(): boolean {
    return this.configured;
  }
  public getPublicKey(): string | null {
    return this.configured ? 'test-vapid-public-key' : null;
  }
  public getRequestTimeoutMs(): number {
    return this.requestTimeoutMs;
  }
  public getUnavailableReason(): string | null {
    return this.configured ? null : 'VAPID missing';
  }
  public async sendNotification(
    subscription: { endpoint: string; p256dh: string; auth: string },
    payload: WebPushNotificationPayload
  ): Promise<WebPushSendOutcome> {
    this.calls.push({ endpoint: subscription.endpoint, payload });
    return this.handler(subscription.endpoint, payload);
  }
}

const VALID_P256DH = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 7)]).toString('base64url');
const VALID_AUTH = Buffer.alloc(16, 3).toString('base64url');

function makeNotification(overrides: Partial<EpisodeNotificationItem> = {}): EpisodeNotificationItem {
  return {
    id: crypto.randomUUID(),
    anilistId: 170942,
    seasonNumber: 1,
    episodeNumber: 14,
    animeTitle: 'Blue Box',
    routeId: 'blue-box-170942',
    episodeTitle: 'Episode 14',
    posterUrl: 'https://s4.anilist.co/cover.jpg',
    thumbnailUrl: 'https://s4.anilist.co/banner.jpg',
    airingAt: 1_750_000_600,
    availableAt: '2026-12-03T05:00:00.000Z',
    createdAt: '2026-12-03T05:00:00.000Z',
    ...overrides,
  };
}

const noopInvalidator: CacheInvalidator = {
  async invalidateAnimeEpisodes() {},
  async invalidateRecentAiring() {},
};

function makeScheduleItem(overrides: Partial<AiringScheduleItem> = {}): AiringScheduleItem {
  return {
    id: 1,
    anilistId: 170942,
    malId: 58001,
    routeId: 'blue-box-170942',
    title: 'Blue Box',
    episode: 14,
    airingAt: 1_750_000_100,
    timeUntilAiring: -10,
    status: 'released',
    poster: 'https://s4.anilist.co/poster.jpg',
    banner: 'https://s4.anilist.co/banner.jpg',
    format: 'TV',
    genres: ['Romance'],
    score: 8.5,
    studios: ['Telecom'],
    totalEpisodes: 25,
    ...overrides,
  };
}

async function withTempSyncStore(fn: (store: EpisodeSyncStore) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), '7anime-push-sync-'));
  const filePath = path.join(dir, 'sync.json');
  const store = new EpisodeSyncStore(filePath);
  try {
    await fn(store);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('1. inserted === false does NOT dispatch; inserted === true dispatches strictly once', async () => {
  await withTempSyncStore(async (syncStore) => {
    const clock = 1_750_000_500;
    const item = makeScheduleItem({ airingAt: clock - 20 });
    const dispatchedIds: string[] = [];

    const service = new EpisodeSyncService({
      store: syncStore,
      nowSec: () => clock,
      scheduleFetcher: async () => ({ items: [item], total: 1 }),
      cacheInvalidator: noopInvalidator,
      notificationDispatcher: {
        async onEpisodeNotificationInserted(notif) {
          dispatchedIds.push(notif.id);
          return { enqueued: 1 };
        },
      },
    });

    await service.syncAiringSchedules();
    const first = await service.runDueSyncCycle();
    assert.equal(first.notificationsEmitted, 1);
    assert.equal(dispatchedIds.length, 1);

    await syncStore.updateJobState(
      { anilistId: item.anilistId, seasonNumber: 1, episodeNumber: item.episode },
      { status: 'scheduled', lockedUntil: null, lockedBy: null }
    );
    const retry = await service.runDueSyncCycle();
    assert.equal(retry.notificationsEmitted, 0);
    assert.equal(dispatchedIds.length, 1);
  });
});

test('2-6. Filters enabled alerts & devices, delivers once, and dedupe_key blocks duplicates', async () => {
  let fakeNow = 1_750_000_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;
  store.simulateTriggerOnInsert = false;

  const webPush = new MockWebPushSender();
  const dispatcher = new NotificationDispatcherService({ store, webPush, concurrency: 2, nowMs: () => fakeNow });

  const oldIso = new Date(fakeNow - 120_000).toISOString();
  store.setAlert('user-a', 101, true, { createdAt: oldIso, updatedAt: oldIso });
  const subA = await store.upsertSubscription({
    userId: 'user-a',
    endpoint: 'https://fcm.googleapis.com/fcm/send/sub-a',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });

  store.setAlert('user-b', 999, true, { createdAt: oldIso, updatedAt: oldIso });
  await store.upsertSubscription({
    userId: 'user-b',
    endpoint: 'https://fcm.googleapis.com/fcm/send/sub-b',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'android-chrome',
  });

  store.setAlert('user-c', 101, false, { createdAt: oldIso, updatedAt: oldIso });
  await store.upsertSubscription({
    userId: 'user-c',
    endpoint: 'https://fcm.googleapis.com/fcm/send/sub-c',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });

  store.setAlert('user-d', 101, true, { createdAt: oldIso, updatedAt: oldIso });
  const subD = await store.upsertSubscription({
    userId: 'user-d',
    endpoint: 'https://fcm.googleapis.com/fcm/send/sub-d',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  store.subscriptions.get(subD.id)!.enabled = false;

  fakeNow += 5_000;
  const notif = makeNotification({
    anilistId: 101,
    episodeNumber: 7,
    createdAt: new Date(fakeNow).toISOString(),
    availableAt: new Date(fakeNow).toISOString(),
  });
  store.seedEpisodeNotification(notif);

  const firstEnqueue = await dispatcher.onEpisodeNotificationInserted(notif);
  assert.equal(firstEnqueue.enqueued, 1);

  const secondEnqueue = await dispatcher.onEpisodeNotificationInserted(notif);
  assert.equal(secondEnqueue.enqueued, 0);
  await store.reconcileRecentNotifications(24);
  assert.equal(store.deliveries.size, 1);

  const drain = await dispatcher.drainPendingDeliveries();
  assert.equal(drain.sent, 1);
  assert.equal(webPush.calls.length, 1);
  assert.equal(webPush.calls[0].endpoint, subA.endpoint);
  assert.equal(webPush.calls[0].payload.tag, '7anime-ep-101-s1-e7');
  assert.equal(webPush.calls[0].payload.url, '/anime/blue-box-170942?ep=7');

  const drain2 = await dispatcher.drainPendingDeliveries();
  assert.equal(drain2.processed, 0);
});

test('A1. Historical Eligibility: Alert disabled at episode event and re-enabled later receives ZERO retroactive push', async () => {
  let fakeNow = 1_750_000_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  // Week ago: user enabled alert and registered subscription
  const weekAgoIso = new Date(fakeNow - 7 * 86_400_000).toISOString();
  store.setAlert('user-toggle', 777, true, { createdAt: weekAgoIso, updatedAt: weekAgoIso });
  await store.upsertSubscription({
    userId: 'user-toggle',
    endpoint: 'https://fcm.googleapis.com/fcm/send/toggle-dev',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });

  // 1 hour before episode: user turns alert OFF (`createdAt` stays week ago, `updatedAt` moves!)
  fakeNow += 100_000;
  store.setAlert('user-toggle', 777, false, { createdAt: weekAgoIso, updatedAt: new Date(fakeNow).toISOString() });

  // Episode airs while alert is disabled -> event-time trigger snapshots 0 deliveries
  fakeNow += 3_600_000;
  const notif = makeNotification({
    anilistId: 777,
    episodeNumber: 5,
    createdAt: new Date(fakeNow).toISOString(),
    availableAt: new Date(fakeNow).toISOString(),
  });
  store.seedEpisodeNotification(notif);
  assert.equal(store.deliveries.size, 0);
  assert.equal(store.dispatchSnapshots.has(notif.id), true);

  // 10 seconds AFTER episode event: user turns alert back ON
  fakeNow += 10_000;
  store.setAlert('user-toggle', 777, true, { createdAt: weekAgoIso, updatedAt: new Date(fakeNow).toISOString() });

  const webPush = new MockWebPushSender();
  const dispatcher = new NotificationDispatcherService({ store, webPush, nowMs: () => fakeNow });

  const rec = await dispatcher.reconcileAndDrain();
  assert.equal(rec.reconciled, 0);
  assert.equal(store.deliveries.size, 0);
  assert.equal(webPush.calls.length, 0);

  // Even if DB trigger had not fired (`dispatchSnapshots` absent), updated_at > en.created_at ALSO blocks it!
  store.dispatchSnapshots.clear();
  const fallbackRec = await store.reconcileRecentNotifications(24);
  assert.equal(fallbackRec, 0, 'updated_at > en.created_at fallback guard must block re-enabled alert');
});

test('A2. Historical Eligibility: Subscription created or re-enabled after episode event receives ZERO retroactive push', async () => {
  let fakeNow = 1_750_000_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  const oldIso = new Date(fakeNow - 86_400_000).toISOString();
  store.setAlert('user-late-sub', 888, true, { createdAt: oldIso, updatedAt: oldIso });

  // Device existed earlier but was expired/disabled (`enabled = false`) before episode aired
  const sub = await store.upsertSubscription({
    userId: 'user-late-sub',
    endpoint: 'https://fcm.googleapis.com/fcm/send/re-enabled-sub',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'android-chrome',
  });
  store.subscriptions.get(sub.id)!.enabled = false;
  store.subscriptions.get(sub.id)!.enabledUpdatedAt = new Date(fakeNow).toISOString();

  // Episode event occurs while device is disabled and new device hasn't registered yet
  fakeNow += 60_000;
  const notif = makeNotification({
    anilistId: 888,
    episodeNumber: 3,
    createdAt: new Date(fakeNow).toISOString(),
    availableAt: new Date(fakeNow).toISOString(),
  });
  store.seedEpisodeNotification(notif);
  assert.equal(store.deliveries.size, 0);

  // Later: user re-enables old endpoint AND adds a second brand-new device
  fakeNow += 15_000;
  await store.upsertSubscription({
    userId: 'user-late-sub',
    endpoint: 'https://fcm.googleapis.com/fcm/send/re-enabled-sub',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'android-chrome',
  });
  await store.upsertSubscription({
    userId: 'user-late-sub',
    endpoint: 'https://fcm.googleapis.com/fcm/send/brand-new-sub',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });

  const webPush = new MockWebPushSender();
  const dispatcher = new NotificationDispatcherService({ store, webPush, nowMs: () => fakeNow });
  await dispatcher.reconcileAndDrain();
  assert.equal(store.deliveries.size, 0);
  assert.equal(webPush.calls.length, 0);

  // Even without dispatchSnapshots (trigger-less fallback), enabledUpdatedAt > en.created_at protects both devices
  store.dispatchSnapshots.clear();
  const fallbackRec = await store.reconcileRecentNotifications(24);
  assert.equal(fallbackRec, 0);
});

test('C1. Two workers concurrently attempting to claim the same delivery only grant ONE winner', async () => {
  const store = new MockPostgresPushStore();
  const sub = await store.upsertSubscription({
    userId: 'user-race',
    endpoint: 'https://fcm.googleapis.com/fcm/send/race',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  store.setAlert('user-race', 123, true);
  const notif = makeNotification({ anilistId: 123 });
  store.seedEpisodeNotification(notif);
  assert.equal(store.deliveries.size, 1);

  const [claimA, claimB] = await Promise.all([
    store.claimDueDeliveries('worker-a', 10, 60),
    store.claimDueDeliveries('worker-b', 10, 60),
  ]);

  assert.equal(claimA.length + claimB.length, 1);
  const winner = claimA.length === 1 ? claimA[0] : claimB[0];
  assert.ok(winner.lockToken);
  assert.equal(winner.targetId, sub.id);
});

test('C2. Lease expiration allows takeover; stale worker completion is cleanly rejected', async () => {
  let fakeNow = 1_750_050_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  await store.upsertSubscription({
    userId: 'user-lease',
    endpoint: 'https://fcm.googleapis.com/fcm/send/lease',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  store.setAlert('user-lease', 321, true);
  const notif = makeNotification({ anilistId: 321, createdAt: new Date(fakeNow).toISOString() });
  store.seedEpisodeNotification(notif);

  // Worker A claims with a 20s lease
  const [claimA] = await store.claimDueDeliveries('worker-a', 10, 20);
  assert.ok(claimA);

  // Advance clock past Worker A's 20s lease
  fakeNow += 25_000;

  // Worker B claims the expired delivery with its own fresh lockToken
  const [claimB] = await store.claimDueDeliveries('worker-b', 10, 60);
  assert.ok(claimB);
  assert.notEqual(claimA.lockToken, claimB.lockToken);

  // Stale Worker A finishes late and tries to mark SENT using old lockToken -> REJECTED!
  const staleAccepted = await store.markDeliverySent(
    claimA.deliveryId,
    'worker-a',
    claimA.lockToken,
    claimA.targetId,
    201,
    new Date(fakeNow).toISOString()
  );
  assert.equal(staleAccepted, false, 'Stale worker with expired/superseded lockToken must be rejected');
  assert.equal(store.deliveries.get(claimB.deliveryId)!.status, 'pending');

  // Active Worker B marks SENT using valid lockToken -> ACCEPTED!
  const validAccepted = await store.markDeliverySent(
    claimB.deliveryId,
    'worker-b',
    claimB.lockToken,
    claimB.targetId,
    201,
    new Date(fakeNow).toISOString()
  );
  assert.equal(validAccepted, true);
  assert.equal(store.deliveries.get(claimB.deliveryId)!.status, 'sent');
});

test('C3. Lease renewal extends in-flight ownership and stalled provider request times out cleanly', async () => {
  let fakeNow = 1_750_060_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  await store.upsertSubscription({
    userId: 'user-renew',
    endpoint: 'https://fcm.googleapis.com/fcm/send/renew',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  store.setAlert('user-renew', 654, true);
  const notif = makeNotification({ anilistId: 654, createdAt: new Date(fakeNow).toISOString() });
  store.seedEpisodeNotification(notif);

  const [claim] = await store.claimDueDeliveries('worker-renew', 10, 30);
  assert.ok(claim);

  // At +15s, lease is renewed for another 30s (new expiry: +45s)
  fakeNow += 15_000;
  const renewed = await store.renewDeliveryLease(claim.deliveryId, 'worker-renew', claim.lockToken, 30);
  assert.equal(renewed, true);

  // At +35s (past original 30s lease, but within renewed 45s lease), Worker B cannot steal it
  fakeNow += 20_000;
  const stolen = await store.claimDueDeliveries('worker-other', 10, 30);
  assert.equal(stolen.length, 0);

  // WebPushService socket timeout ceiling aborts hung client calls deterministically
  const hangingWebPush = new WebPushService({
    vapidPublicKey: 'test-pub-12345678901234567890',
    vapidPrivateKey: 'test-priv-1234567890123456789',
    vapidSubject: 'mailto:test@7anime.to',
    requestTimeoutMs: 1_000, // 1s socket timeout + 2s ceiling = 3s max wait, well inside 60s lease
    client: {
      setVapidDetails() {},
      sendNotification() {
        return new Promise(() => {}); // Never settles
      },
    } as any,
  });
  const timedOut = await hangingWebPush.sendNotification(
    { endpoint: 'https://fcm.googleapis.com/fcm/send/hang', p256dh: VALID_P256DH, auth: VALID_AUTH },
    {
      type: 'test_notification',
      notificationId: 't-timeout',
      tag: 't-timeout',
      title: 'T',
      body: 'B',
      icon: '/pwa-192x192.png',
      badge: '/pwa-badge-96.png',
      url: '/',
      timestamp: fakeNow,
    }
  );
  assert.equal(timedOut.kind, 'transient_error');
  assert.match(timedOut.error, /timeout/i);
});

test('D. Process crash before provider send does NOT consume retry attempts', async () => {
  let fakeNow = 1_750_070_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  await store.upsertSubscription({
    userId: 'user-crash-pre',
    endpoint: 'https://fcm.googleapis.com/fcm/send/crash-pre',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  store.setAlert('user-crash-pre', 987, true);
  const notif = makeNotification({ anilistId: 987, createdAt: new Date(fakeNow).toISOString() });
  store.seedEpisodeNotification(notif);

  // Worker crashes right after claiming twice BEFORE calling provider
  const [c1] = await store.claimDueDeliveries('crash-worker-1', 10, 15);
  assert.equal(c1.attempts, 0);
  assert.equal(c1.claimCount, 1);

  fakeNow += 20_000;
  const [c2] = await store.claimDueDeliveries('crash-worker-2', 10, 15);
  assert.equal(c2.attempts, 0, 'Pre-send crash must leave attempts at 0');
  assert.equal(c2.claimCount, 2);

  // Now restarted dispatcher runs cleanly with maxAttempts = 2 -> still has FULL 2 send attempts!
  fakeNow += 20_000;
  let sendCount = 0;
  const webPush = new MockWebPushSender();
  webPush.handler = async () => {
    sendCount += 1;
    return sendCount === 1
      ? { kind: 'transient_error', statusCode: 503, error: 'Temporary 503' }
      : { kind: 'sent', statusCode: 201 };
  };

  const dispatcher = new NotificationDispatcherService({
    store,
    webPush,
    nowMs: () => fakeNow,
    maxAttempts: 2,
    baseRetryDelayMs: 5_000,
  });

  const d1 = await dispatcher.drainPendingDeliveries();
  assert.equal(d1.retried, 1);
  const row = Array.from(store.deliveries.values())[0];
  assert.equal(row.attempts, 1);
  assert.equal(row.status, 'pending');

  fakeNow += 6_000;
  const d2 = await dispatcher.drainPendingDeliveries();
  assert.equal(d2.sent, 1);
  assert.equal(row.attempts, 2);
  assert.equal(row.status, 'sent');
});

test('7. HTTP 404/410 marks delivery skipped_gone and disables stale subscription', async () => {
  const store = new MockPostgresPushStore();
  const webPush = new MockWebPushSender();
  webPush.handler = async () => ({ kind: 'gone', statusCode: 410, error: 'Gone' });

  const dispatcher = new NotificationDispatcherService({ store, webPush });
  store.setAlert('user-1', 303, true);
  const sub = await store.upsertSubscription({
    userId: 'user-1',
    endpoint: 'https://fcm.googleapis.com/fcm/send/expired-1',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  const notif = makeNotification({ anilistId: 303 });
  store.seedEpisodeNotification(notif);

  const drain = await dispatcher.drainPendingDeliveries();
  assert.equal(drain.skippedGone, 1);

  const updatedSub = store.subscriptions.get(sub.id)!;
  assert.equal(updatedSub.enabled, false);
  assert.equal(updatedSub.failCount, 1);
  const deliv = Array.from(store.deliveries.values())[0];
  assert.equal(deliv.status, 'skipped_gone');
  assert.equal(deliv.providerStatus, 410);
});

test('8. Transient errors retry with exponential backoff and terminate after maxAttempts', async () => {
  let fakeNow = 1_750_000_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  const webPush = new MockWebPushSender();
  webPush.handler = async () => ({ kind: 'transient_error', statusCode: 503, error: 'Upstream 503' });

  const dispatcher = new NotificationDispatcherService({
    store,
    webPush,
    nowMs: () => fakeNow,
    maxAttempts: 3,
    baseRetryDelayMs: 10_000,
    maxRetryDelayMs: 60_000,
  });

  store.setAlert('user-r', 404, true);
  await store.upsertSubscription({
    userId: 'user-r',
    endpoint: 'https://fcm.googleapis.com/fcm/send/retry-1',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  const notif = makeNotification({ anilistId: 404, createdAt: new Date(fakeNow).toISOString() });
  store.seedEpisodeNotification(notif);

  const r1 = await dispatcher.drainPendingDeliveries();
  assert.equal(r1.retried, 1);
  const d1 = Array.from(store.deliveries.values())[0];
  assert.equal(d1.status, 'pending');
  assert.equal(d1.attempts, 1);
  assert.equal(Date.parse(d1.nextAttemptAt), fakeNow + 10_000);

  fakeNow += 5_000;
  assert.equal((await dispatcher.drainPendingDeliveries()).processed, 0);

  fakeNow += 6_000;
  const r2 = await dispatcher.drainPendingDeliveries();
  assert.equal(r2.retried, 1);
  assert.equal(d1.attempts, 2);
  assert.equal(Date.parse(d1.nextAttemptAt), fakeNow + 20_000);

  fakeNow += 21_000;
  const r3 = await dispatcher.drainPendingDeliveries();
  assert.equal(r3.failed, 1);
  assert.equal(d1.status, 'failed');
  assert.equal(d1.attempts, 3);
  assert.equal(d1.errorMessage, 'Upstream 503');

  fakeNow += 600_000;
  assert.equal((await dispatcher.drainPendingDeliveries()).processed, 0);
});

test('9. Pending deliveries & un-snapshotted notification recover cleanly after simulated restart', async () => {
  let fakeNow = 1_750_100_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;
  store.simulateTriggerOnInsert = false;

  const preExistingIso = new Date(fakeNow - 300_000).toISOString();
  store.setAlert('user-crash', 505, true, { createdAt: preExistingIso, updatedAt: preExistingIso });
  await store.upsertSubscription({
    userId: 'user-crash',
    endpoint: 'https://fcm.googleapis.com/fcm/send/crash-recovery',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'android-chrome',
  });

  fakeNow += 60_000;
  const crashedNotif = makeNotification({
    anilistId: 505,
    createdAt: new Date(fakeNow).toISOString(),
    availableAt: new Date(fakeNow).toISOString(),
  });
  store.seedEpisodeNotification(crashedNotif);
  assert.equal(store.deliveries.size, 0);

  const webPush2 = new MockWebPushSender();
  const restartedDispatcher = new NotificationDispatcherService({
    store,
    webPush: webPush2,
    nowMs: () => fakeNow,
  });

  const recovered = await restartedDispatcher.reconcileAndDrain();
  assert.equal(recovered.reconciled, 1);
  assert.equal(recovered.processed, 1);
  assert.equal(webPush2.calls.length, 1);
  assert.equal(Array.from(store.deliveries.values())[0].status, 'sent');
});

test('10-11. Missing VAPID config and dispatcher/provider failures never break EpisodeSyncService', async () => {
  const brokenVapid = new WebPushService({
    vapidPublicKey: '',
    vapidPrivateKey: '',
    vapidSubject: '',
  });
  assert.equal(brokenVapid.isConfigured(), false);
  const outcome = await brokenVapid.sendNotification(
    { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: VALID_P256DH, auth: VALID_AUTH },
    {
      type: 'test_notification',
      notificationId: 't1',
      tag: 't1',
      title: 'Test',
      body: 'Body',
      icon: '/pwa-192x192.png',
      badge: '/pwa-badge-96.png',
      url: '/',
      timestamp: Date.now(),
    }
  );
  assert.equal(outcome.kind, 'permanent_error');

  await withTempSyncStore(async (syncStore) => {
    const clock = 1_750_200_500;
    const item = makeScheduleItem({ anilistId: 606, episode: 2, airingAt: clock - 30 });
    const throwingDispatcher = new NotificationDispatcherService({
      store: Object.assign(new MockPostgresPushStore(), { shouldThrowOnEnqueue: true }),
      webPush: brokenVapid,
    });

    const service = new EpisodeSyncService({
      store: syncStore,
      nowSec: () => clock,
      scheduleFetcher: async () => ({ items: [item], total: 1 }),
      cacheInvalidator: noopInvalidator,
      notificationDispatcher: {
        async onEpisodeNotificationInserted(notif) {
          await throwingDispatcher.onEpisodeNotificationInserted(notif);
          throw new Error('Unexpected provider failure');
        },
      },
    });

    await service.syncAiringSchedules();
    const res = await service.runDueSyncCycle();
    assert.equal(res.catalogEnsured, 1);
    assert.equal(res.notificationsEmitted, 1);
    const job = await syncStore.getJob(606, 1, 2);
    assert.equal(job?.status, 'synced');
  });
});

test('12. Ownership isolation, input validation, and no local JSON fallback', async () => {
  const store = new MockPostgresPushStore();
  const subB = await store.upsertSubscription({
    userId: 'user-b',
    endpoint: 'https://fcm.googleapis.com/fcm/send/user-b-device',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });

  assert.deepEqual(await store.listUserSubscriptions('user-a'), []);
  assert.equal(await store.deleteUserSubscription('user-a', subB.id), false);
  assert.equal(store.subscriptions.has(subB.id), true);

  assert.equal(
    validatePushSubscriptionInput({
      endpoint: 'http://insecure.example.com/push',
      keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
    }).ok,
    false
  );
  assert.equal(
    validatePushSubscriptionInput({
      endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
      keys: { p256dh: 'short-key', auth: VALID_AUTH },
    }).ok,
    false
  );
  assert.equal(
    validatePushSubscriptionInput({
      endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
      keys: { p256dh: VALID_P256DH, auth: 'bad' },
    }).ok,
    false
  );
  assert.equal(
    validatePushSubscriptionInput({
      endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
      keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
      deviceLabel: 'Windows Chrome',
    }).ok,
    true
  );

  const prodStore = new SupabasePushNotificationStore();
  const persistence = await prodStore.checkPersistence();
  assert.equal(persistence.available, false);
  assert.ok(persistence.reason && persistence.reason.length > 10);

  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: any = null;
  const mockRes = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: unknown) {
      body = payload;
      return this;
    },
  } as any;

  await NotificationController.upsertSubscription({ body: {} } as any, mockRes);
  assert.equal(statusCode, 401);
  assert.equal(body?.success, false);
  assert.match(headers['cache-control'] || '', /no-store/);
});

test('SQL Migration Hardening Verification: search_path = "", least-privilege grants, trigger, and idempotency', async () => {
  const sql = await fs.readFile(MIGRATION_SQL_PATH, 'utf8');

  // Every SECURITY DEFINER block must explicitly pin search_path = ''
  const secDefinerCount = (sql.match(/SECURITY DEFINER/g) || []).length;
  const emptySearchPathCount = (sql.match(/SET search_path = ''/g) || []).length;
  assert.ok(secDefinerCount >= 8, 'Expected hardened SECURITY DEFINER functions');
  assert.equal(emptySearchPathCount, secDefinerCount, 'All SECURITY DEFINER functions must set search_path = \'\'');

  // Direct write permissions for authenticated/anon must NOT exist on push tables
  assert.doesNotMatch(sql, /GRANT\s+(?:ALL|INSERT|UPDATE|DELETE)[^;]*ON\s+TABLE\s+public\.(?:push_subscriptions|notification_deliveries|notification_dispatch_snapshots)\s+TO\s+(?:anon|authenticated)/i);
  assert.match(sql, /REVOKE ALL ON TABLE public\.push_subscriptions FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.notification_deliveries FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.notification_dispatch_snapshots FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /GRANT ALL ON TABLE public\.push_subscriptions TO service_role;/);
  assert.match(sql, /GRANT ALL ON TABLE public\.notification_deliveries TO service_role;/);
  assert.match(sql, /GRANT ALL ON TABLE public\.notification_dispatch_snapshots TO service_role;/);

  // Trigger and idempotent DDL guards for repeated execution
  assert.match(sql, /DROP TRIGGER IF EXISTS trg_episode_notifications_enqueue_web_push ON public\.episode_notifications;/);
  assert.match(sql, /DROP FUNCTION IF EXISTS public\.claim_due_web_push_deliveries\(TEXT, INTEGER, INTEGER\);/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS lock_token UUID;/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS claim_count INTEGER NOT NULL DEFAULT 0;/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS enabled_updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog\.now\(\);/);

  // Trigger subtransaction isolation and enabled_updated_at change-tracking trigger
  assert.doesNotMatch(sql, /pg_catalog\.(?:least|greatest|coalesce)/i);
  assert.match(sql, /IF TG_OP = 'INSERT' THEN\s+NEW\.enabled_updated_at := pg_catalog\.now\(\);/);
  assert.match(sql, /EXCEPTION WHEN OTHERS THEN/);
  assert.match(sql, /RAISE WARNING '\[push_notifications\] Non-fatal enqueue failure/);
  assert.match(sql, /CREATE TRIGGER trg_push_subscriptions_enabled_updated_at/);
  assert.match(sql, /IF NEW\.enabled IS DISTINCT FROM OLD\.enabled THEN/);
});

test('13. Trigger enqueue failure rolls back cleanly without aborting episode insert and recovers via reconciliation', async () => {
  let fakeNow = 1_750_300_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  const preIso = new Date(fakeNow - 120_000).toISOString();
  store.setAlert('user-recover', 1111, true, { createdAt: preIso, updatedAt: preIso });
  const sub = await store.upsertSubscription({
    userId: 'user-recover',
    endpoint: 'https://fcm.googleapis.com/fcm/send/recover-trigger',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });

  // Simulate DB trigger failure during episode_notifications insert
  fakeNow += 60_000;
  store.simulateTriggerFailure = true;
  const notif = makeNotification({
    anilistId: 1111,
    episodeNumber: 4,
    createdAt: new Date(fakeNow).toISOString(),
    availableAt: new Date(fakeNow).toISOString(),
  });
  store.seedEpisodeNotification(notif);

  // Canonical episode notification MUST survive trigger enqueue failure, and NO false snapshot remains
  assert.equal(store.episodeNotifications.has(notif.id), true);
  assert.equal(store.dispatchSnapshots.has(notif.id), false);
  assert.equal(store.deliveries.size, 0);
  assert.equal(store.triggerWarnings.length, 1);

  // Recovery sweep picks up un-snapshotted notification cleanly
  store.simulateTriggerFailure = false;
  const webPush = new MockWebPushSender();
  const dispatcher = new NotificationDispatcherService({ store, webPush, nowMs: () => fakeNow });
  const rec = await dispatcher.reconcileAndDrain();

  assert.equal(rec.reconciled, 1);
  assert.equal(rec.processed, 1);
  assert.equal(webPush.calls.length, 1);
  assert.equal(store.dispatchSnapshots.has(notif.id), true);

  // Re-running reconciliation skips already-snapshotted event and preserves enabled_updated_at on last_success_at update
  const rec2 = await dispatcher.reconcileAndDrain();
  assert.equal(rec2.reconciled, 0);
  assert.equal(rec2.processed, 0);
  assert.equal(store.subscriptions.get(sub.id)!.enabledUpdatedAt, sub.enabledUpdatedAt);
});

test('14. Stale worker receiving false from completion RPC reports leaseLost and never reports sent', async () => {
  let fakeNow = 1_750_400_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  store.setAlert('user-stale-disp', 2222, true);
  await store.upsertSubscription({
    userId: 'user-stale-disp',
    endpoint: 'https://fcm.googleapis.com/fcm/send/stale-disp',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  const notif = makeNotification({ anilistId: 2222, createdAt: new Date(fakeNow).toISOString() });
  store.seedEpisodeNotification(notif);

  const webPush = new MockWebPushSender();
  // Simulate slow send where lease expires and another worker takes over before completion RPC runs
  webPush.handler = async () => {
    fakeNow += 30_000; // exceed 10s lease during provider call
    await store.claimDueDeliveries('worker-newer', 10, 60);
    return { kind: 'sent', statusCode: 201 };
  };

  const staleDispatcher = new NotificationDispatcherService({
    store,
    webPush,
    workerId: 'worker-stale',
    leaseSeconds: 10,
    leaseRenewIntervalMs: 60_000, // avoid renewal before simulated expiry
    nowMs: () => fakeNow,
  });

  const drainRes = await staleDispatcher.drainPendingDeliveries();
  assert.equal(drainRes.sent, 0, 'Stale worker rejected by completion RPC must NEVER report sent');
  assert.equal(drainRes.leaseLost, 1);

  const row = Array.from(store.deliveries.values())[0];
  assert.equal(row.status, 'pending');
  assert.equal(row.lockedBy, 'worker-newer', 'Newer worker ownership must remain intact');
});

test('15. enabledUpdatedAt updates on transition (disable/reactivate) and stays unchanged on unrelated updates', async () => {
  let fakeNow = 1_750_500_000_000;
  const store = new MockPostgresPushStore();
  store.nowMs = () => fakeNow;

  const created = await store.upsertSubscription({
    userId: 'user-ts',
    endpoint: 'https://fcm.googleapis.com/fcm/send/ts-check',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });

  // Unrelated re-upsert while already enabled does NOT move enabledUpdatedAt
  fakeNow += 60_000;
  const refreshed = await store.upsertSubscription({
    userId: 'user-ts',
    endpoint: 'https://fcm.googleapis.com/fcm/send/ts-check',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
    deviceLabel: 'Renamed Device',
  });
  assert.equal(refreshed.enabledUpdatedAt, created.enabledUpdatedAt);

  // Automatic disablement moves enabledUpdatedAt forward
  fakeNow += 60_000;
  await store.disableSubscription(created.id, 'HTTP 410');
  const disabledTime = store.subscriptions.get(created.id)!.enabledUpdatedAt;
  assert.notEqual(disabledTime, created.enabledUpdatedAt);

  // User reactivation moves enabledUpdatedAt forward again
  fakeNow += 60_000;
  const reactivated = await store.upsertSubscription({
    userId: 'user-ts',
    endpoint: 'https://fcm.googleapis.com/fcm/send/ts-check',
    p256dh: VALID_P256DH,
    auth: VALID_AUTH,
    platform: 'windows-chrome',
  });
  assert.equal(reactivated.enabled, true);
  assert.equal(reactivated.enabledUpdatedAt, new Date(fakeNow).toISOString());
});
