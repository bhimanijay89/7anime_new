import type { EpisodeNotificationItem, EpisodeSyncStatusSummary } from '@7anime/shared';

export type SyncJobStatus = 'scheduled' | 'synced';

export interface EpisodeSyncJob {
  id: string;
  anilistId: number;
  malId?: number | null;
  seasonNumber: number;
  episodeNumber: number;
  routeId: string;
  animeTitle: string;
  posterUrl?: string;
  bannerUrl?: string;
  airingAt: number; // UTC unix seconds
  status: SyncJobStatus;
  lastCheckedAt: string | null;
  lockedUntil: number | null; // UTC unix seconds
  lockedBy: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogSyncEpisode {
  id: string;
  anilistId: number;
  seasonNumber: number;
  episodeNumber: number;
  routeId: string;
  animeTitle: string;
  title: string;
  thumbnailUrl?: string;
  posterUrl?: string;
  airingAt: number;
  metadataVerified: boolean;
  source: string;
  syncedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserAnimeAlertRecord {
  id: string;
  userId: string;
  anilistId: number;
  animeTitle: string;
  routeId: string;
  posterUrl?: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleUpsertInput {
  anilistId: number;
  malId?: number | null;
  seasonNumber: number;
  episodeNumber: number;
  routeId: string;
  animeTitle: string;
  posterUrl?: string;
  bannerUrl?: string;
  airingAt: number;
}

export interface SyncStoreState {
  schedules: Record<string, EpisodeSyncJob>;
  catalogEpisodes: Record<string, CatalogSyncEpisode>;
  notifications: Record<string, EpisodeNotificationItem>;
  userAlerts: Record<string, UserAnimeAlertRecord>;
  meta: {
    lastScheduleRefreshAt: string | null;
    lastWorkerRunAt: string | null;
  };
}

export type EpisodeSyncSummary = EpisodeSyncStatusSummary;

export function makeEpisodeIdentityKey(
  anilistId: number,
  seasonNumber: number,
  episodeNumber: number
): string {
  return `${anilistId}:s${seasonNumber}:e${episodeNumber}`;
}
