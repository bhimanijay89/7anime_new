import crypto from 'node:crypto';
import type { AiringScheduleItem, EpisodeNotificationItem, EpisodeSyncStatusSummary } from '@7anime/shared';
import { config } from '../../config/env.js';
import { redisCache } from '../cache/redis-cache.service.js';
import { AniListProvider } from '../metadata/providers/anilist.provider.js';
import { notificationDispatcher } from '../notifications/notification-dispatcher.service.js';
import {
  episodeSyncStore,
  type IEpisodeSyncStore,
} from './episode-sync.store.js';
import type {
  CatalogSyncEpisode,
  EpisodeSyncJob,
  ScheduleUpsertInput,
} from './episode-sync.types.js';

export type ScheduleFetcher = (
  startSec: number,
  endSec: number,
  page: number,
  perPage: number
) => Promise<{ items: AiringScheduleItem[]; total: number }>;

export interface CacheInvalidator {
  invalidateAnimeEpisodes(anilistId: number): Promise<void>;
  invalidateRecentAiring(): Promise<void>;
}

export interface EpisodeNotificationDispatcherHook {
  onEpisodeNotificationInserted(notification: EpisodeNotificationItem): Promise<{ enqueued: number }>;
}

export interface EpisodeSyncServiceOptions {
  store?: IEpisodeSyncStore;
  scheduleFetcher?: ScheduleFetcher;
  cacheInvalidator?: CacheInvalidator;
  notificationDispatcher?: EpisodeNotificationDispatcherHook | null;
  nowSec?: () => number;
  claimLeaseSeconds?: number;
  scheduleRefreshIntervalMs?: number;
  dueCheckIntervalMs?: number;
}

/**
 * Extracts explicit season number from AniList sequel titles when present (e.g. "Season 2",
 * "2nd Season", "3rd Season"), while preserving `(anilistId, seasonNumber, episodeNumber)` canonical keys.
 */
export function deriveSyncSeasonNumber(title: string, romajiTitle?: string): number {
  const combined = `${title || ''} ${romajiTitle || ''}`;
  const seasonMatch = combined.match(/\bseason\s+(\d+)\b/i) || combined.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/i);
  if (seasonMatch) {
    const parsed = Number.parseInt(seasonMatch[1], 10);
    if (Number.isInteger(parsed) && parsed > 0 && parsed < 50) {
      return parsed;
    }
  }
  return 1;
}

const defaultCacheInvalidator: CacheInvalidator = {
  async invalidateAnimeEpisodes(anilistId: number) {
    await redisCache.del(`anime:episodes:v11:${anilistId}`);
  },
  async invalidateRecentAiring() {
    await redisCache.delByPrefix('anime:recent-airing:');
    await redisCache.delByPrefix('anilist:recent-airing:');
    await redisCache.delByPrefix('7anime:v1:homepage:feed:');
  },
};

export class EpisodeSyncService {
  private store: IEpisodeSyncStore;
  private scheduleFetcher: ScheduleFetcher;
  private cacheInvalidator: CacheInvalidator;
  private notificationDispatcher: EpisodeNotificationDispatcherHook | null;
  private nowSec: () => number;
  private claimLeaseSeconds: number;
  private scheduleRefreshIntervalMs: number;
  private dueCheckIntervalMs: number;

  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private dueCheckTimer: ReturnType<typeof setInterval> | null = null;
  private isRunningDueCycle = false;

  constructor(options: EpisodeSyncServiceOptions = {}) {
    this.store = options.store ?? episodeSyncStore;
    this.scheduleFetcher =
      options.scheduleFetcher ?? ((s, e, p, pp) => AniListProvider.getWeeklyAiringSchedule(s, e, p, pp));
    this.cacheInvalidator = options.cacheInvalidator ?? defaultCacheInvalidator;
    this.notificationDispatcher =
      options.notificationDispatcher === undefined ? notificationDispatcher : options.notificationDispatcher;
    this.nowSec = options.nowSec ?? (() => Math.floor(Date.now() / 1000));
    this.claimLeaseSeconds = options.claimLeaseSeconds ?? 90;
    this.scheduleRefreshIntervalMs = options.scheduleRefreshIntervalMs ?? 15 * 60 * 1000;
    this.dueCheckIntervalMs = options.dueCheckIntervalMs ?? 60 * 1000;
  }

  /**
   * Starts automatic background synchronization:
   * - Immediately ingests missed & upcoming AniList airing schedules (-12h .. +48h).
   * - Runs missed-job due recovery at boot.
   * - Schedules lightweight due polling (60s) and schedule refresh (15m).
   */
  public startScheduler(): void {
    if (!config.episodeSyncEnabled || this.dueCheckTimer) {
      return;
    }

    // Startup recovery: refresh schedule and process any missed episodes while offline
    void this.runRecoveryBootstrap();

    this.dueCheckTimer = setInterval(() => {
      void this.runDueSyncCycle('interval-worker');
    }, this.dueCheckIntervalMs);
    this.dueCheckTimer.unref();

    this.schedulerTimer = setInterval(() => {
      void this.syncAiringSchedules();
    }, this.scheduleRefreshIntervalMs);
    this.schedulerTimer.unref();

    console.log(
      `[EpisodeSyncService] Scheduler started (due check: ${Math.round(this.dueCheckIntervalMs / 1000)}s, schedule refresh: ${Math.round(this.scheduleRefreshIntervalMs / 60000)}m)`
    );
  }

  public stopScheduler(): void {
    if (this.dueCheckTimer) {
      clearInterval(this.dueCheckTimer);
      this.dueCheckTimer = null;
    }
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  public isSchedulerRunning(): boolean {
    return this.dueCheckTimer !== null;
  }

  private async runRecoveryBootstrap(): Promise<void> {
    try {
      await this.syncAiringSchedules(12 * 3600, 48 * 3600);
      await this.runDueSyncCycle('startup-recovery');
    } catch (err) {
      console.warn('[EpisodeSyncService] Recovery bootstrap warning:', (err as Error).message);
    }
  }

  /**
   * Queries AniList airing schedule universally across all eligible anime (not hardcoded to a shortlist)
   * and upserts schedule jobs keyed by (anilistId, seasonNumber, episodeNumber).
   */
  public async syncAiringSchedules(
    lookbackSec: number = 12 * 3600,
    lookaheadSec: number = 48 * 3600,
    maxPages: number = 4
  ): Promise<{ fetched: number; scheduled: number }> {
    const now = this.nowSec();
    const start = now - lookbackSec;
    const end = now + lookaheadSec;
    const allItems: ScheduleUpsertInput[] = [];

    for (let page = 1; page <= maxPages; page++) {
      const res = await this.scheduleFetcher(start, end, page, 50);
      if (!res?.items || res.items.length === 0) {
        break;
      }

      for (const item of res.items) {
        if (!item.anilistId || !item.episode || item.episode <= 0 || !item.airingAt) {
          continue;
        }
        allItems.push({
          anilistId: item.anilistId,
          malId: item.malId ?? null,
          seasonNumber: deriveSyncSeasonNumber(item.title, item.romajiTitle),
          episodeNumber: item.episode,
          routeId: item.routeId,
          animeTitle: item.title,
          posterUrl: item.poster || undefined,
          bannerUrl: item.banner || undefined,
          airingAt: item.airingAt,
        });
      }

      if (res.items.length < 50) {
        break;
      }
    }

    const scheduled = await this.store.upsertSchedules(allItems, now);
    await this.store.setMetaTimestamps({
      lastScheduleRefreshAt: new Date(now * 1000).toISOString(),
    });
    return { fetched: allItems.length, scheduled };
  }

  /**
   * Claims due jobs atomically and synchronizes released episodes purely from schedule data:
   * - Creates Catalog Episode immediately when airing time is reached (`Episode N` + poster fallback)
   * - Emits at most one idempotent release notification per episode identity
   * - Never probes AniVault or third-party HLS APIs in the background
   */
  public async runDueSyncCycle(
    workerId: string = `worker-${crypto.randomUUID().slice(0, 8)}`,
    batchLimit: number = 15
  ): Promise<{
    claimed: number;
    catalogEnsured: number;
    notificationsEmitted: number;
  }> {
    if (this.isRunningDueCycle) {
      return {
        claimed: 0,
        catalogEnsured: 0,
        notificationsEmitted: 0,
      };
    }

    this.isRunningDueCycle = true;
    try {
      const now = this.nowSec();
      const jobs = await this.store.claimDueJobs(workerId, now, batchLimit, this.claimLeaseSeconds);
      await this.store.setMetaTimestamps({ lastWorkerRunAt: new Date(now * 1000).toISOString() });

      const summary = {
        claimed: jobs.length,
        catalogEnsured: 0,
        notificationsEmitted: 0,
      };

      let anyUpdated = false;
      for (const job of jobs) {
        const outcome = await this.processClaimedJob(job, now);
        if (outcome.catalogEnsured) {
          summary.catalogEnsured++;
          anyUpdated = true;
        }
        if (outcome.notificationEmitted) summary.notificationsEmitted++;
      }

      if (anyUpdated) {
        await this.cacheInvalidator.invalidateRecentAiring();
      }

      return summary;
    } finally {
      this.isRunningDueCycle = false;
    }
  }

  private async processClaimedJob(
    job: EpisodeSyncJob,
    nowSec: number
  ): Promise<{
    catalogEnsured: boolean;
    notificationEmitted: boolean;
  }> {
    const nowIso = new Date(nowSec * 1000).toISOString();
    const fallbackTitle = `Episode ${job.episodeNumber}`;
    const fallbackThumb = job.bannerUrl || job.posterUrl;

    // 1. Insert episode into catalog immediately once airing time passes (no HLS polling)
    const cat = await this.store.upsertCatalogEpisode({
      anilistId: job.anilistId,
      seasonNumber: job.seasonNumber,
      episodeNumber: job.episodeNumber,
      routeId: job.routeId,
      animeTitle: job.animeTitle,
      title: fallbackTitle,
      thumbnailUrl: fallbackThumb,
      posterUrl: job.posterUrl,
      airingAt: job.airingAt,
      syncedAt: nowIso,
    });

    // 2. Mark schedule job synced & release claim lease
    await this.store.updateJobState(
      {
        anilistId: job.anilistId,
        seasonNumber: job.seasonNumber,
        episodeNumber: job.episodeNumber,
      },
      {
        status: 'synced',
        lastCheckedAt: nowIso,
        lockedUntil: null,
        lockedBy: null,
        lastError: null,
      }
    );

    // 3. Emit at most one idempotent release notification per canonical episode identity
    const notifRes = await this.store.emitNotificationOnce({
      anilistId: job.anilistId,
      seasonNumber: job.seasonNumber,
      episodeNumber: job.episodeNumber,
      animeTitle: job.animeTitle,
      routeId: job.routeId,
      episodeTitle: cat.title || fallbackTitle,
      posterUrl: job.posterUrl,
      thumbnailUrl: cat.thumbnailUrl || fallbackThumb,
      airingAt: job.airingAt,
      availableAt: nowIso,
    });

    // 4. Trigger additional delivery channels strictly on newly inserted episode notifications.
    // Delivery/provider failures never throw out of processClaimedJob() or stall scheduling.
    if (notifRes.inserted && this.notificationDispatcher) {
      try {
        await this.notificationDispatcher.onEpisodeNotificationInserted(notifRes.notification);
      } catch (err) {
        console.warn(
          '[EpisodeSyncService] Notification dispatch warning (episode sync preserved):',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    await this.cacheInvalidator.invalidateAnimeEpisodes(job.anilistId);

    return {
      catalogEnsured: true,
      notificationEmitted: notifRes.inserted,
    };
  }

  public async getCatalogEpisodesForAnime(anilistId: number): Promise<CatalogSyncEpisode[]> {
    return this.store.getCatalogEpisodesByAnime(anilistId);
  }

  public async getRecentCatalogEpisodes(limit = 24): Promise<CatalogSyncEpisode[]> {
    return this.store.getRecentCatalogEpisodes(limit);
  }

  public async getRecentNotifications(limit = 30): Promise<EpisodeNotificationItem[]> {
    return this.store.getRecentNotifications(limit);
  }

  public async getStatus(): Promise<EpisodeSyncStatusSummary> {
    return this.store.getSummary(config.episodeSyncEnabled, this.isSchedulerRunning());
  }
}

export const episodeSyncService = new EpisodeSyncService();
