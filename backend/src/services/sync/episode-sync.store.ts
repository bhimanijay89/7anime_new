import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { EpisodeNotificationItem, EpisodeSyncStatusSummary } from '@7anime/shared';
import { config } from '../../config/env.js';
import { supabaseService } from '../supabase/supabase.service.js';
import {
  type CatalogSyncEpisode,
  type EpisodeSyncJob,
  type ScheduleUpsertInput,
  type SyncJobStatus,
  type SyncStoreState,
  type UserAnimeAlertRecord,
  makeEpisodeIdentityKey,
} from './episode-sync.types.js';

export interface IEpisodeSyncStore {
  getStorageMode(): 'supabase' | 'file';
  upsertSchedules(items: ScheduleUpsertInput[], nowSec: number): Promise<number>;
  claimDueJobs(workerId: string, nowSec: number, limit: number, leaseSeconds: number): Promise<EpisodeSyncJob[]>;
  updateJobState(
    key: { anilistId: number; seasonNumber: number; episodeNumber: number },
    patch: {
      status: SyncJobStatus;
      lastCheckedAt?: string | null;
      lockedUntil?: number | null;
      lockedBy?: string | null;
      lastError?: string | null;
    }
  ): Promise<EpisodeSyncJob | null>;
  upsertCatalogEpisode(input: {
    anilistId: number;
    seasonNumber: number;
    episodeNumber: number;
    routeId: string;
    animeTitle: string;
    title: string;
    thumbnailUrl?: string;
    posterUrl?: string;
    airingAt: number;
    syncedAt?: string;
  }): Promise<CatalogSyncEpisode>;
  emitNotificationOnce(input: {
    anilistId: number;
    seasonNumber: number;
    episodeNumber: number;
    animeTitle: string;
    routeId: string;
    episodeTitle: string;
    posterUrl?: string;
    thumbnailUrl?: string;
    airingAt: number;
    availableAt: string;
  }): Promise<{ inserted: boolean; notification: EpisodeNotificationItem }>;
  getCatalogEpisodesByAnime(anilistId: number): Promise<CatalogSyncEpisode[]>;
  getRecentCatalogEpisodes(limit: number): Promise<CatalogSyncEpisode[]>;
  getRecentNotifications(limit: number): Promise<EpisodeNotificationItem[]>;
  getUserAlerts(userId: string): Promise<UserAnimeAlertRecord[]>;
  setUserAlert(input: {
    userId: string;
    anilistId: number;
    animeTitle: string;
    routeId: string;
    posterUrl?: string;
    enabled: boolean;
  }): Promise<UserAnimeAlertRecord>;
  setMetaTimestamps(patch: { lastScheduleRefreshAt?: string; lastWorkerRunAt?: string }): Promise<void>;
  getSummary(enabled: boolean, schedulerRunning: boolean): Promise<EpisodeSyncStatusSummary>;
  getJob(anilistId: number, seasonNumber: number, episodeNumber: number): Promise<EpisodeSyncJob | null>;
}

function emptyState(): SyncStoreState {
  return {
    schedules: {},
    catalogEpisodes: {},
    notifications: {},
    userAlerts: {},
    meta: {
      lastScheduleRefreshAt: null,
      lastWorkerRunAt: null,
    },
  };
}

/**
 * Durable Episode Synchronization Store:
 * - Primary cloud store: Supabase PostgreSQL via `service_role` client when configured & migrated.
 * - Zero-config / local / test fallback: Atomic JSON file store (`temp -> rename`) protected by an in-process async mutex.
 */
export class EpisodeSyncStore implements IEpisodeSyncStore {
  private filePath: string;
  private state: SyncStoreState | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private supabaseChecked = false;
  private supabaseAvailable = false;

  constructor(filePath: string = config.episodeSyncDataFile) {
    this.filePath = filePath;
  }

  private async getSupabaseAdmin(): Promise<SupabaseClient | null> {
    const admin = supabaseService.getAdminClient();
    if (!admin) return null;

    if (!this.supabaseChecked) {
      this.supabaseChecked = true;
      try {
        const { error } = await admin.from('anime_sync_schedules').select('id').limit(1);
        this.supabaseAvailable = !error;
        if (error) {
          console.warn(
            `[EpisodeSyncStore] Supabase sync tables unavailable (${error.message}); using local durable file store ${this.filePath}`
          );
        }
      } catch {
        this.supabaseAvailable = false;
      }
    }

    return this.supabaseAvailable ? admin : null;
  }

  public getStorageMode(): 'supabase' | 'file' {
    return this.supabaseAvailable ? 'supabase' : 'file';
  }

  private async withFileLock<T>(fn: (state: SyncStoreState) => Promise<T> | T, persist: boolean): Promise<T> {
    const run = this.writeQueue.then(async () => {
      if (!this.state) {
        this.state = await this.loadStateFromDisk();
      }
      const res = await fn(this.state);
      if (persist) {
        await this.flushStateToDisk(this.state);
      }
      return res;
    });
    this.writeQueue = run.catch(() => {});
    return run;
  }

  private async loadStateFromDisk(): Promise<SyncStoreState> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<SyncStoreState>;
      return {
        schedules: parsed.schedules ?? {},
        catalogEpisodes: parsed.catalogEpisodes ?? {},
        notifications: parsed.notifications ?? {},
        userAlerts: parsed.userAlerts ?? {},
        meta: {
          lastScheduleRefreshAt: parsed.meta?.lastScheduleRefreshAt ?? null,
          lastWorkerRunAt: parsed.meta?.lastWorkerRunAt ?? null,
        },
      };
    } catch {
      return emptyState();
    }
  }

  private async flushStateToDisk(state: SyncStoreState): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }

  public async upsertSchedules(items: ScheduleUpsertInput[], nowSec: number): Promise<number> {
    if (items.length === 0) return 0;

    const admin = await this.getSupabaseAdmin();
    if (admin) {
      let upserted = 0;
      const nowIso = new Date(nowSec * 1000).toISOString();
      for (const item of items) {
        const { data: existing } = await admin
          .from('anime_sync_schedules')
          .select('id, status, airing_at')
          .eq('anilist_id', item.anilistId)
          .eq('season_number', item.seasonNumber)
          .eq('episode_number', item.episodeNumber)
          .maybeSingle();

        const nextStatus: SyncJobStatus =
          existing?.status === 'synced'
            ? 'synced'
            : 'scheduled';

        const { error } = await admin.from('anime_sync_schedules').upsert(
          {
            anilist_id: item.anilistId,
            mal_id: item.malId ?? null,
            season_number: item.seasonNumber,
            episode_number: item.episodeNumber,
            route_id: item.routeId,
            anime_title: item.animeTitle,
            poster_url: item.posterUrl ?? null,
            banner_url: item.bannerUrl ?? null,
            airing_at: item.airingAt,
            status: nextStatus,
            updated_at: nowIso,
          },
          { onConflict: 'anilist_id,season_number,episode_number' }
        );
        if (!error) upserted++;
      }
      return upserted;
    }

    return this.withFileLock((state) => {
      const nowIso = new Date(nowSec * 1000).toISOString();
      let count = 0;
      for (const item of items) {
        const key = makeEpisodeIdentityKey(item.anilistId, item.seasonNumber, item.episodeNumber);
        const existing = state.schedules[key];
        if (!existing) {
          state.schedules[key] = {
            id: crypto.randomUUID(),
            anilistId: item.anilistId,
            malId: item.malId ?? null,
            seasonNumber: item.seasonNumber,
            episodeNumber: item.episodeNumber,
            routeId: item.routeId,
            animeTitle: item.animeTitle,
            posterUrl: item.posterUrl,
            bannerUrl: item.bannerUrl,
            airingAt: item.airingAt,
            status: 'scheduled',
            lastCheckedAt: null,
            lockedUntil: null,
            lockedBy: null,
            lastError: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          count++;
        } else {
          // Preserve synced state unless postponed into future? No, synced remains synced; future scheduled items update timestamp.
          const postponedToFuture = item.airingAt > nowSec && existing.status !== 'synced';
          state.schedules[key] = {
            ...existing,
            malId: item.malId ?? existing.malId ?? null,
            routeId: item.routeId || existing.routeId,
            animeTitle: item.animeTitle || existing.animeTitle,
            posterUrl: item.posterUrl || existing.posterUrl,
            bannerUrl: item.bannerUrl || existing.bannerUrl,
            airingAt: item.airingAt,
            status: postponedToFuture ? 'scheduled' : existing.status,
            updatedAt: nowIso,
          };
          count++;
        }
      }
      return count;
    }, true);
  }

  public async claimDueJobs(
    workerId: string,
    nowSec: number,
    limit: number,
    leaseSeconds: number
  ): Promise<EpisodeSyncJob[]> {
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data: candidates, error } = await admin
        .from('anime_sync_schedules')
        .select('*')
        .eq('status', 'scheduled')
        .lte('airing_at', nowSec)
        .or(`locked_until.is.null,locked_until.lte.${nowSec}`)
        .order('airing_at', { ascending: true })
        .limit(limit);

      if (error || !candidates) return [];
      const claimed: EpisodeSyncJob[] = [];
      const leaseUntil = nowSec + leaseSeconds;

      for (const row of candidates) {
        const { data: updated, error: claimErr } = await admin
          .from('anime_sync_schedules')
          .update({
            locked_until: leaseUntil,
            locked_by: workerId,
            updated_at: new Date(nowSec * 1000).toISOString(),
          })
          .eq('id', row.id)
          .or(`locked_until.is.null,locked_until.lte.${nowSec}`)
          .select('*')
          .maybeSingle();

        if (!claimErr && updated) {
          claimed.push(mapSupabaseScheduleRow(updated));
        }
      }
      return claimed;
    }

    return this.withFileLock((state) => {
      const leaseUntil = nowSec + leaseSeconds;
      const nowIso = new Date(nowSec * 1000).toISOString();

      const eligible = Object.values(state.schedules)
        .filter((job) => {
          if (job.status !== 'scheduled') return false;
          if (job.airingAt > nowSec) return false;
          if (job.lockedUntil !== null && job.lockedUntil > nowSec) return false;
          return true;
        })
        .sort((a, b) => a.airingAt - b.airingAt)
        .slice(0, limit);

      const claimed: EpisodeSyncJob[] = [];
      for (const job of eligible) {
        const key = makeEpisodeIdentityKey(job.anilistId, job.seasonNumber, job.episodeNumber);
        const locked: EpisodeSyncJob = {
          ...job,
          lockedBy: workerId,
          lockedUntil: leaseUntil,
          updatedAt: nowIso,
        };
        state.schedules[key] = locked;
        claimed.push({ ...locked });
      }
      return claimed;
    }, claimedPersist());
  }

  public async updateJobState(
    keyObj: { anilistId: number; seasonNumber: number; episodeNumber: number },
    patch: {
      status: SyncJobStatus;
      lastCheckedAt?: string | null;
      lockedUntil?: number | null;
      lockedBy?: string | null;
      lastError?: string | null;
    }
  ): Promise<EpisodeSyncJob | null> {
    const admin = await this.getSupabaseAdmin();
    const nowIso = new Date().toISOString();
    if (admin) {
      const updatePayload: Record<string, unknown> = {
        status: patch.status,
        locked_until: patch.lockedUntil !== undefined ? patch.lockedUntil : null,
        locked_by: patch.lockedBy !== undefined ? patch.lockedBy : null,
        updated_at: nowIso,
      };
      if (patch.lastCheckedAt !== undefined) updatePayload.last_checked_at = patch.lastCheckedAt;
      if (patch.lastError !== undefined) updatePayload.last_error = patch.lastError;

      const { data } = await admin
        .from('anime_sync_schedules')
        .update(updatePayload)
        .eq('anilist_id', keyObj.anilistId)
        .eq('season_number', keyObj.seasonNumber)
        .eq('episode_number', keyObj.episodeNumber)
        .select('*')
        .maybeSingle();

      return data ? mapSupabaseScheduleRow(data) : null;
    }

    return this.withFileLock((state) => {
      const key = makeEpisodeIdentityKey(keyObj.anilistId, keyObj.seasonNumber, keyObj.episodeNumber);
      const existing = state.schedules[key];
      if (!existing) return null;
      const updated: EpisodeSyncJob = {
        ...existing,
        status: patch.status,
        lastCheckedAt: patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : existing.lastCheckedAt,
        lockedUntil: patch.lockedUntil !== undefined ? patch.lockedUntil : null,
        lockedBy: patch.lockedBy !== undefined ? patch.lockedBy : null,
        lastError: patch.lastError !== undefined ? patch.lastError : existing.lastError,
        updatedAt: nowIso,
      };
      state.schedules[key] = updated;
      return { ...updated };
    }, true);
  }

  public async upsertCatalogEpisode(input: {
    anilistId: number;
    seasonNumber: number;
    episodeNumber: number;
    routeId: string;
    animeTitle: string;
    title: string;
    thumbnailUrl?: string;
    posterUrl?: string;
    airingAt: number;
    syncedAt?: string;
  }): Promise<CatalogSyncEpisode> {
    const nowIso = new Date().toISOString();
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data: existing } = await admin
        .from('catalog_episodes')
        .select('*')
        .eq('anilist_id', input.anilistId)
        .eq('season_number', input.seasonNumber)
        .eq('episode_number', input.episodeNumber)
        .maybeSingle();

      const finalTitle = existing?.title && existing.title !== `Episode ${input.episodeNumber}`
        ? existing.title
        : input.title || `Episode ${input.episodeNumber}`;
      const finalThumb = existing?.thumbnail_url || input.thumbnailUrl || input.posterUrl || null;

      const { data } = await admin
        .from('catalog_episodes')
        .upsert(
          {
            anilist_id: input.anilistId,
            season_number: input.seasonNumber,
            episode_number: input.episodeNumber,
            route_id: input.routeId,
            anime_title: input.animeTitle,
            title: finalTitle,
            thumbnail_url: finalThumb,
            poster_url: input.posterUrl ?? existing?.poster_url ?? null,
            airing_at: input.airingAt,
            metadata_verified: Boolean(existing?.metadata_verified),
            source: 'episode_sync',
            synced_at: input.syncedAt ?? existing?.synced_at ?? nowIso,
            updated_at: nowIso,
          },
          { onConflict: 'anilist_id,season_number,episode_number' }
        )
        .select('*')
        .single();

      return mapSupabaseCatalogRow(data);
    }

    return this.withFileLock((state) => {
      const key = makeEpisodeIdentityKey(input.anilistId, input.seasonNumber, input.episodeNumber);
      const existing = state.catalogEpisodes[key];
      const next: CatalogSyncEpisode = {
        id: existing?.id ?? crypto.randomUUID(),
        anilistId: input.anilistId,
        seasonNumber: input.seasonNumber,
        episodeNumber: input.episodeNumber,
        routeId: input.routeId || existing?.routeId || `anime-${input.anilistId}`,
        animeTitle: input.animeTitle || existing?.animeTitle || 'Anime',
        title:
          existing?.title && existing.title !== `Episode ${input.episodeNumber}`
            ? existing.title
            : input.title || `Episode ${input.episodeNumber}`,
        thumbnailUrl: existing?.thumbnailUrl || input.thumbnailUrl || input.posterUrl,
        posterUrl: input.posterUrl || existing?.posterUrl,
        airingAt: input.airingAt,
        metadataVerified: existing?.metadataVerified ?? false,
        source: existing?.source ?? 'episode_sync',
        syncedAt: input.syncedAt ?? existing?.syncedAt ?? nowIso,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      state.catalogEpisodes[key] = next;
      return { ...next };
    }, true);
  }

  public async emitNotificationOnce(input: {
    anilistId: number;
    seasonNumber: number;
    episodeNumber: number;
    animeTitle: string;
    routeId: string;
    episodeTitle: string;
    posterUrl?: string;
    thumbnailUrl?: string;
    airingAt: number;
    availableAt: string;
  }): Promise<{ inserted: boolean; notification: EpisodeNotificationItem }> {
    const nowIso = new Date().toISOString();
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data: existing } = await admin
        .from('episode_notifications')
        .select('*')
        .eq('anilist_id', input.anilistId)
        .eq('season_number', input.seasonNumber)
        .eq('episode_number', input.episodeNumber)
        .maybeSingle();

      if (existing) {
        return { inserted: false, notification: mapSupabaseNotifRow(existing) };
      }

      const { data: insertedRow, error } = await admin
        .from('episode_notifications')
        .insert({
          anilist_id: input.anilistId,
          season_number: input.seasonNumber,
          episode_number: input.episodeNumber,
          anime_title: input.animeTitle,
          route_id: input.routeId,
          episode_title: input.episodeTitle,
          poster_url: input.posterUrl ?? null,
          thumbnail_url: input.thumbnailUrl ?? input.posterUrl ?? null,
          airing_at: input.airingAt,
          available_at: input.availableAt,
          created_at: nowIso,
        })
        .select('*')
        .maybeSingle();

      if (!error && insertedRow) {
        return { inserted: true, notification: mapSupabaseNotifRow(insertedRow) };
      }

      // Unique violation race condition -> fetch existing record cleanly
      const { data: raced } = await admin
        .from('episode_notifications')
        .select('*')
        .eq('anilist_id', input.anilistId)
        .eq('season_number', input.seasonNumber)
        .eq('episode_number', input.episodeNumber)
        .single();

      return { inserted: false, notification: mapSupabaseNotifRow(raced) };
    }

    return this.withFileLock((state) => {
      const key = makeEpisodeIdentityKey(input.anilistId, input.seasonNumber, input.episodeNumber);
      const existing = state.notifications[key];
      if (existing) {
        return { inserted: false, notification: { ...existing } };
      }
      const created: EpisodeNotificationItem = {
        id: crypto.randomUUID(),
        anilistId: input.anilistId,
        seasonNumber: input.seasonNumber,
        episodeNumber: input.episodeNumber,
        animeTitle: input.animeTitle,
        routeId: input.routeId,
        episodeTitle: input.episodeTitle,
        posterUrl: input.posterUrl,
        thumbnailUrl: input.thumbnailUrl ?? input.posterUrl,
        airingAt: input.airingAt,
        availableAt: input.availableAt,
        createdAt: nowIso,
      };
      state.notifications[key] = created;
      return { inserted: true, notification: { ...created } };
    }, true);
  }

  public async getCatalogEpisodesByAnime(anilistId: number): Promise<CatalogSyncEpisode[]> {
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('catalog_episodes')
        .select('*')
        .eq('anilist_id', anilistId)
        .order('episode_number', { ascending: true });
      return (data || []).map(mapSupabaseCatalogRow);
    }

    return this.withFileLock((state) => {
      return Object.values(state.catalogEpisodes)
        .filter((e) => e.anilistId === anilistId)
        .sort((a, b) => a.episodeNumber - b.episodeNumber)
        .map((e) => ({ ...e }));
    }, false);
  }

  public async getRecentCatalogEpisodes(limit: number): Promise<CatalogSyncEpisode[]> {
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('catalog_episodes')
        .select('*')
        .order('airing_at', { ascending: false })
        .limit(limit);
      return (data || []).map(mapSupabaseCatalogRow);
    }

    return this.withFileLock((state) => {
      return Object.values(state.catalogEpisodes)
        .sort((a, b) => b.airingAt - a.airingAt || b.episodeNumber - a.episodeNumber)
        .slice(0, limit)
        .map((e) => ({ ...e }));
    }, false);
  }

  public async getRecentNotifications(limit: number): Promise<EpisodeNotificationItem[]> {
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('episode_notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      return (data || []).map(mapSupabaseNotifRow);
    }

    return this.withFileLock((state) => {
      return Object.values(state.notifications)
        .sort((a, b) => b.airingAt - a.airingAt || b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((n) => ({ ...n }));
    }, false);
  }

  public async getUserAlerts(userId: string): Promise<UserAnimeAlertRecord[]> {
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('user_anime_alerts')
        .select('*')
        .eq('user_id', userId)
        .eq('enabled', true)
        .order('updated_at', { ascending: false });
      return (data || []).map(mapSupabaseAlertRow);
    }

    return this.withFileLock((state) => {
      return Object.values(state.userAlerts)
        .filter((a) => a.userId === userId && a.enabled)
        .map((a) => ({ ...a }));
    }, false);
  }

  public async setUserAlert(input: {
    userId: string;
    anilistId: number;
    animeTitle: string;
    routeId: string;
    posterUrl?: string;
    enabled: boolean;
  }): Promise<UserAnimeAlertRecord> {
    const nowIso = new Date().toISOString();
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('user_anime_alerts')
        .upsert(
          {
            user_id: input.userId,
            anilist_id: input.anilistId,
            anime_title: input.animeTitle,
            route_id: input.routeId,
            poster_url: input.posterUrl ?? null,
            enabled: input.enabled,
            updated_at: nowIso,
          },
          { onConflict: 'user_id,anilist_id' }
        )
        .select('*')
        .single();
      return mapSupabaseAlertRow(data);
    }

    return this.withFileLock((state) => {
      const key = `${input.userId}:${input.anilistId}`;
      const existing = state.userAlerts[key];
      const rec: UserAnimeAlertRecord = {
        id: existing?.id ?? crypto.randomUUID(),
        userId: input.userId,
        anilistId: input.anilistId,
        animeTitle: input.animeTitle,
        routeId: input.routeId,
        posterUrl: input.posterUrl ?? existing?.posterUrl,
        enabled: input.enabled,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      state.userAlerts[key] = rec;
      return { ...rec };
    }, true);
  }

  public async setMetaTimestamps(patch: {
    lastScheduleRefreshAt?: string;
    lastWorkerRunAt?: string;
  }): Promise<void> {
    await this.withFileLock((state) => {
      if (patch.lastScheduleRefreshAt !== undefined) {
        state.meta.lastScheduleRefreshAt = patch.lastScheduleRefreshAt;
      }
      if (patch.lastWorkerRunAt !== undefined) {
        state.meta.lastWorkerRunAt = patch.lastWorkerRunAt;
      }
    }, false);
  }

  public async getSummary(enabled: boolean, schedulerRunning: boolean): Promise<EpisodeSyncStatusSummary> {
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const [schedRes, catRes, notifRes] = await Promise.all([
        admin.from('anime_sync_schedules').select('status'),
        admin.from('catalog_episodes').select('id', { count: 'exact', head: true }),
        admin.from('episode_notifications').select('id', { count: 'exact', head: true }),
      ]);
      const statuses = (schedRes.data || []) as Array<{ status: SyncJobStatus }>;
      const meta = await this.withFileLock((s) => s.meta, false);
      return {
        enabled,
        storageMode: 'supabase',
        schedulerRunning,
        lastScheduleRefreshAt: meta.lastScheduleRefreshAt,
        lastWorkerRunAt: meta.lastWorkerRunAt,
        counts: {
          scheduled: statuses.filter((s) => s.status === 'scheduled').length,
          synced: statuses.filter((s) => s.status === 'synced').length,
          catalogEpisodes: catRes.count ?? 0,
          notifications: notifRes.count ?? 0,
        },
      };
    }

    return this.withFileLock((state) => {
      const jobs = Object.values(state.schedules);
      return {
        enabled,
        storageMode: 'file',
        schedulerRunning,
        lastScheduleRefreshAt: state.meta.lastScheduleRefreshAt,
        lastWorkerRunAt: state.meta.lastWorkerRunAt,
        counts: {
          scheduled: jobs.filter((s) => s.status === 'scheduled').length,
          synced: jobs.filter((s) => s.status === 'synced').length,
          catalogEpisodes: Object.keys(state.catalogEpisodes).length,
          notifications: Object.keys(state.notifications).length,
        },
      };
    }, false);
  }

  public async getJob(
    anilistId: number,
    seasonNumber: number,
    episodeNumber: number
  ): Promise<EpisodeSyncJob | null> {
    const admin = await this.getSupabaseAdmin();
    if (admin) {
      const { data } = await admin
        .from('anime_sync_schedules')
        .select('*')
        .eq('anilist_id', anilistId)
        .eq('season_number', seasonNumber)
        .eq('episode_number', episodeNumber)
        .maybeSingle();
      return data ? mapSupabaseScheduleRow(data) : null;
    }

    return this.withFileLock((state) => {
      const key = makeEpisodeIdentityKey(anilistId, seasonNumber, episodeNumber);
      return state.schedules[key] ? { ...state.schedules[key] } : null;
    }, false);
  }
}

function claimedPersist(): boolean {
  return true;
}

function mapSupabaseScheduleRow(row: any): EpisodeSyncJob {
  return {
    id: row.id,
    anilistId: Number(row.anilist_id),
    malId: row.mal_id ? Number(row.mal_id) : null,
    seasonNumber: Number(row.season_number ?? 1),
    episodeNumber: Number(row.episode_number),
    routeId: row.route_id,
    animeTitle: row.anime_title,
    posterUrl: row.poster_url ?? undefined,
    bannerUrl: row.banner_url ?? undefined,
    airingAt: Number(row.airing_at),
    status: row.status === 'synced' || row.status === 'verified_available' ? 'synced' : 'scheduled',
    lastCheckedAt: row.last_checked_at ?? null,
    lockedUntil: row.locked_until !== null && row.locked_until !== undefined ? Number(row.locked_until) : null,
    lockedBy: row.locked_by ?? null,
    lastError: row.last_error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSupabaseCatalogRow(row: any): CatalogSyncEpisode {
  return {
    id: row.id,
    anilistId: Number(row.anilist_id),
    seasonNumber: Number(row.season_number ?? 1),
    episodeNumber: Number(row.episode_number),
    routeId: row.route_id,
    animeTitle: row.anime_title,
    title: row.title,
    thumbnailUrl: row.thumbnail_url ?? undefined,
    posterUrl: row.poster_url ?? undefined,
    airingAt: Number(row.airing_at),
    metadataVerified: Boolean(row.metadata_verified),
    source: row.source ?? 'episode_sync',
    syncedAt: row.synced_at ?? row.verified_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSupabaseNotifRow(row: any): EpisodeNotificationItem {
  return {
    id: row.id,
    anilistId: Number(row.anilist_id),
    seasonNumber: Number(row.season_number ?? 1),
    episodeNumber: Number(row.episode_number),
    animeTitle: row.anime_title,
    routeId: row.route_id,
    episodeTitle: row.episode_title,
    posterUrl: row.poster_url ?? undefined,
    thumbnailUrl: row.thumbnail_url ?? undefined,
    airingAt: Number(row.airing_at),
    availableAt: row.available_at,
    createdAt: row.created_at,
  };
}

function mapSupabaseAlertRow(row: any): UserAnimeAlertRecord {
  return {
    id: row.id,
    userId: row.user_id,
    anilistId: Number(row.anilist_id),
    animeTitle: row.anime_title,
    routeId: row.route_id,
    posterUrl: row.poster_url ?? undefined,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const episodeSyncStore = new EpisodeSyncStore();
