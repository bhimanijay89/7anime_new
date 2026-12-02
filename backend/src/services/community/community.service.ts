import type {
  AnimeCommunityResponse,
  AnimeReviewsResponse,
  ExternalFavouritesResponse,
  ExternalReviewItem,
} from '@7anime/shared';
import { redisCache } from '../cache/redis-cache.service.js';
import { AniListProvider } from '../metadata/providers/anilist.provider.js';
import { MalProvider } from '../metadata/providers/mal.provider.js';
import { ExternalIdResolverService } from '../metadata/resolver/external-id-resolver.service.js';
import { supabaseService } from '../supabase/supabase.service.js';

export const COMMUNITY_FAVOURITES_TTL_SECONDS = 1800; // 30 minutes
export const COMMUNITY_REVIEWS_TTL_SECONDS = 3600; // 1 hour

export const MAL_REVIEWS_LIMITATION =
  'Official MyAnimeList API v2 does not expose public anime text review endpoints.';

interface CachedAniListReviewsPayload {
  malId: number | null;
  favourites: number | null;
  reviews: ExternalReviewItem[];
  total: number;
}

export interface CommunityCacheAdapter {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<boolean>;
}

export interface CommunityProviders {
  fetchAniListReviews: (anilistId: number, page: number, perPage: number) => ReturnType<typeof AniListProvider.getAnimeReviews>;
  fetchMalFavourites: (malId: number) => Promise<number | null>;
  resolveExternalIds: (anilistId: number) => Promise<{ malId?: number } | null>;
  getLikesState: (animeId: number, userId?: string, accessToken?: string) => ReturnType<typeof supabaseService.getAnimeLikesState>;
}

const DEFAULT_PROVIDERS: CommunityProviders = {
  fetchAniListReviews: (id, page, perPage) => AniListProvider.getAnimeReviews(id, page, perPage),
  fetchMalFavourites: (malId) => MalProvider.getAnimeFavoritesCount(malId),
  resolveExternalIds: (id) => ExternalIdResolverService.resolve(id),
  getLikesState: (animeId, userId, accessToken) => supabaseService.getAnimeLikesState(animeId, userId, accessToken),
};

export function communityFavouritesAniListKey(anilistId: number): string {
  return `community:favourites:anilist:${anilistId}`;
}

export function communityFavouritesMalKey(malId: number): string {
  return `community:favourites:mal:${malId}`;
}

export function communityReviewsAniListKey(anilistId: number, page: number): string {
  return `community:reviews:anilist:${anilistId}:p${page}`;
}

/**
 * Coordinates temporary Redis caching for external AniList/MAL community data
 * (favourites + text reviews) while keeping native 7Anime likes strictly in Supabase.
 */
export class CommunityService {
  private readonly cache: CommunityCacheAdapter;
  private readonly providers: CommunityProviders;
  private readonly inFlightReviews = new Map<string, Promise<AnimeReviewsResponse>>();
  private readonly inFlightFavourites = new Map<string, Promise<ExternalFavouritesResponse & { malId: number | null }>>();

  constructor(
    cache: CommunityCacheAdapter = redisCache,
    providers: CommunityProviders = DEFAULT_PROVIDERS
  ) {
    this.cache = cache;
    this.providers = providers;
  }

  public async getExternalFavourites(
    anilistId: number,
    malIdHint?: number | null
  ): Promise<ExternalFavouritesResponse & { malId: number | null }> {
    const validMalHint = typeof malIdHint === 'number' && Number.isInteger(malIdHint) && malIdHint > 0 ? malIdHint : null;
    const inflightKey = `${anilistId}:${validMalHint ?? 'auto'}`;
    const existing = this.inFlightFavourites.get(inflightKey);
    if (existing) return existing;

    const task = (async (): Promise<ExternalFavouritesResponse & { malId: number | null }> => {
      try {
        const alKey = communityFavouritesAniListKey(anilistId);
        let anilistFavourites = await this.cache.get<number | null>(alKey);
        let resolvedMalId = validMalHint;

        if (anilistFavourites === null) {
          // Reuse cached page-1 review bundle if already fetched, otherwise query AniList cleanly
          const revCached = await this.cache.get<CachedAniListReviewsPayload>(communityReviewsAniListKey(anilistId, 1));
          if (revCached && typeof revCached.favourites === 'number') {
            anilistFavourites = revCached.favourites;
            resolvedMalId = resolvedMalId ?? revCached.malId;
            await this.cache.set(alKey, anilistFavourites, COMMUNITY_FAVOURITES_TTL_SECONDS);
          } else {
            const alRes = await this.providers.fetchAniListReviews(anilistId, 1, 20);
            if (alRes.available) {
              resolvedMalId = resolvedMalId ?? alRes.malId;
              if (typeof alRes.favourites === 'number') {
                anilistFavourites = alRes.favourites;
                await this.cache.set(alKey, anilistFavourites, COMMUNITY_FAVOURITES_TTL_SECONDS);
              }
              await this.cache.set(
                communityReviewsAniListKey(anilistId, 1),
                {
                  malId: alRes.malId,
                  favourites: alRes.favourites,
                  reviews: alRes.reviews,
                  total: alRes.total,
                } satisfies CachedAniListReviewsPayload,
                COMMUNITY_REVIEWS_TTL_SECONDS
              );
            }
          }
        }

        if (!resolvedMalId) {
          const ext = await this.providers.resolveExternalIds(anilistId).catch(() => null);
          if (ext?.malId && ext.malId > 0) resolvedMalId = ext.malId;
        }

        let malFavourites: number | null = null;
        if (resolvedMalId) {
          const malKey = communityFavouritesMalKey(resolvedMalId);
          malFavourites = await this.cache.get<number | null>(malKey);
          if (malFavourites === null) {
            const fetchedMalFav = await this.providers.fetchMalFavourites(resolvedMalId);
            if (typeof fetchedMalFav === 'number') {
              malFavourites = fetchedMalFav;
              await this.cache.set(malKey, malFavourites, COMMUNITY_FAVOURITES_TTL_SECONDS);
            }
          }
        }

        return {
          anilistFavourites: typeof anilistFavourites === 'number' ? anilistFavourites : null,
          malFavourites: typeof malFavourites === 'number' ? malFavourites : null,
          malId: resolvedMalId,
        };
      } finally {
        this.inFlightFavourites.delete(inflightKey);
      }
    })();

    this.inFlightFavourites.set(inflightKey, task);
    return task;
  }

  public async getExternalReviews(
    anilistId: number,
    options: { malId?: number | null; page?: number; perPage?: number } = {}
  ): Promise<AnimeReviewsResponse> {
    const page = Math.max(1, Math.min(20, Math.floor(options.page ?? 1)));
    const perPage = Math.max(1, Math.min(50, Math.floor(options.perPage ?? 20)));
    const validMalHint =
      typeof options.malId === 'number' && Number.isInteger(options.malId) && options.malId > 0
        ? options.malId
        : null;

    const inflightKey = `${anilistId}:p${page}:n${perPage}:${validMalHint ?? 'auto'}`;
    const existing = this.inFlightReviews.get(inflightKey);
    if (existing) return existing;

    const task = (async (): Promise<AnimeReviewsResponse> => {
      try {
        const revKey = communityReviewsAniListKey(anilistId, page);
        const cached = await this.cache.get<CachedAniListReviewsPayload>(revKey);

        let payload: CachedAniListReviewsPayload | null = cached;
        let anilistAvailable = Boolean(cached);
        let anilistError: string | undefined;

        if (!payload) {
          const alRes = await this.providers.fetchAniListReviews(anilistId, page, perPage);
          anilistAvailable = alRes.available;
          anilistError = alRes.error;
          if (alRes.available) {
            payload = {
              malId: alRes.malId,
              favourites: alRes.favourites,
              reviews: alRes.reviews,
              total: alRes.total,
            };
            await this.cache.set(revKey, payload, COMMUNITY_REVIEWS_TTL_SECONDS);
            if (typeof alRes.favourites === 'number') {
              await this.cache.set(
                communityFavouritesAniListKey(anilistId),
                alRes.favourites,
                COMMUNITY_FAVOURITES_TTL_SECONDS
              );
            }
          }
        }

        const resolvedMalId = validMalHint ?? payload?.malId ?? null;
        const reviews = payload?.reviews ?? [];

        return {
          animeId: anilistId,
          malId: resolvedMalId,
          reviews,
          totalCount: payload?.total ?? reviews.length,
          sources: {
            anilist: {
              available: anilistAvailable,
              count: reviews.length,
              ...(anilistError ? { error: anilistError } : {}),
            },
            myanimelist: {
              available: false,
              count: 0,
              limitation: MAL_REVIEWS_LIMITATION,
            },
          },
        };
      } finally {
        this.inFlightReviews.delete(inflightKey);
      }
    })();

    this.inFlightReviews.set(inflightKey, task);
    return task;
  }

  public async getAnimeCommunity(
    anilistId: number,
    options: { malId?: number | null; userId?: string; accessToken?: string } = {}
  ): Promise<AnimeCommunityResponse> {
    // Fetch reviews (which also retrieves AniList favourites + idMal) in parallel with Supabase likes
    // so a cold cache miss triggers only one AniList GraphQL request.
    const [reviews, likes] = await Promise.all([
      this.getExternalReviews(anilistId, { malId: options.malId, page: 1, perPage: 20 }),
      this.providers.getLikesState(anilistId, options.userId, options.accessToken),
    ]);

    const favs = await this.getExternalFavourites(
      anilistId,
      options.malId ?? reviews.malId ?? null
    );

    return {
      animeId: anilistId,
      malId: favs.malId ?? reviews.malId ?? null,
      favourites: {
        anilistFavourites: favs.anilistFavourites,
        malFavourites: favs.malFavourites,
      },
      likes: {
        animeId: likes.animeId,
        likeCount: likes.likeCount,
        userLiked: likes.userLiked,
        ...(typeof likes.available === 'boolean' ? { available: likes.available } : {}),
        ...(likes.errorCode ? { errorCode: likes.errorCode } : {}),
        ...(likes.unavailableReason ? { unavailableReason: likes.unavailableReason } : {}),
      },
      reviews,
    };
  }
}

export const communityService = new CommunityService();
