import { Request, Response } from 'express';
import { config } from '../config/env.js';
import { AniListProvider } from '../services/metadata/providers/anilist.provider.js';
import { AnimeResolverService } from '../services/metadata/resolver/anime-resolver.service.js';
import { ExternalIdResolverService } from '../services/metadata/resolver/external-id-resolver.service.js';
import { LogoResolverService } from '../services/metadata/resolver/logo-resolver.service.js';
import { EpisodeResolverService } from '../services/metadata/resolver/episode-resolver.service.js';
import { anilistBreaker, malBreaker, tmdbBreaker } from '../services/metadata/resolver/circuit-breaker.service.js';
import { FOUR_DAYS_SECONDS, redisCache } from '../services/cache/redis-cache.service.js';
import { episodeSyncService } from '../services/sync/episode-sync.service.js';
import { communityService } from '../services/community/community.service.js';
import { supabaseService } from '../services/supabase/supabase.service.js';
import type { AuthenticatedRequest } from '../middleware/auth.middleware.js';
import { AnimeSearchResult, RecentAiredEpisodeItem } from '@7anime/shared';

export class AnimeController {
  /**
   * GET /api/anime/feed?season=&year=
   * Returns shared homepage feed sections cached in Redis for 4 days (345,600s).
   */
  public static async getHomepageFeed(req: Request, res: Response): Promise<void> {
    try {
      const now = new Date();
      const month = now.getUTCMonth();
      const fallbackSeason: 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL' =
        month < 3 ? 'WINTER' : month < 6 ? 'SPRING' : month < 9 ? 'SUMMER' : 'FALL';
      const rawSeason = String(req.query.season || fallbackSeason).toUpperCase();
      const season = (
        rawSeason === 'WINTER' || rawSeason === 'SPRING' || rawSeason === 'SUMMER' || rawSeason === 'FALL'
          ? rawSeason
          : fallbackSeason
      ) as 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';
      const parsedYear = parseInt(String(req.query.year || now.getUTCFullYear()), 10);
      const seasonYear = Number.isInteger(parsedYear) && parsedYear >= 1970 && parsedYear <= 2100
        ? parsedYear
        : now.getUTCFullYear();

      const feed = await AniListProvider.getHomepageFeed(season, seasonYear);
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
      res.json({
        success: true,
        data: feed,
      });
    } catch (err) {
      console.error('[AnimeController.getHomepageFeed] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to load homepage anime feed.',
      });
    }
  }

  /**
   * GET /api/anime/search?q=&page=&limit=
   */
  public static async search(req: Request, res: Response): Promise<void> {
    try {
      const query = (req.query.q as string || '').trim();
      const page = parseInt(req.query.page as string || '1', 10);
      const limit = Math.min(parseInt(req.query.limit as string || '20', 10), 50);

      if (!query) {
        res.status(400).json({
          success: false,
          error: 'Search query parameter "q" is required.',
        });
        return;
      }

      const cacheKey = `anime:search:${query.toLowerCase()}:${page}:${limit}`;
      const result = await redisCache.getOrSet(
        cacheKey,
        async () => {
          const anilistResponse = await AniListProvider.searchAnime(query, page, limit);

          // Resolve each media item
          const resolvedItems = await Promise.all(
            anilistResponse.media.map((media) => AnimeResolverService.resolveMedia(media))
          );

          return {
            items: resolvedItems,
            total: anilistResponse.pageInfo.total,
            page: anilistResponse.pageInfo.currentPage,
            hasMore: anilistResponse.pageInfo.hasNextPage,
          } as AnimeSearchResult;
        },
        FOUR_DAYS_SECONDS // 4 days shared Redis TTL (345,600s)
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err) {
      console.error('[AnimeController.search] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to search anime.',
      });
    }
  }

  /**
   * GET /api/anime/trending?page=&limit=
   */
  public static async getTrending(req: Request, res: Response): Promise<void> {
    try {
      const page = parseInt(req.query.page as string || '1', 10);
      const limit = Math.min(parseInt(req.query.limit as string || '10', 10), 30);

      const cacheKey = `anime:trending:${page}:${limit}`;
      const resolvedItems = await redisCache.getOrSet(
        cacheKey,
        async () => {
          const mediaList = await AniListProvider.getTrendingAnime(page, limit);
          return Promise.all(
            mediaList.map((media) => AnimeResolverService.resolveMedia(media))
          );
        },
        FOUR_DAYS_SECONDS // 4 days shared Redis TTL (345,600s)
      );

      res.json({
        success: true,
        data: resolvedItems,
      });
    } catch (err) {
      console.error('[AnimeController.getTrending] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch trending anime.',
      });
    }
  }

  /**
   * GET /api/anime/recent-airing?page=&limit=
   * Returns real recently aired episodes directly from AniList schedule.
   */
  public static async getRecentAiring(req: Request, res: Response): Promise<void> {
    try {
      const page = parseInt(req.query.page as string || '1', 10);
      const limit = Math.min(parseInt(req.query.limit as string || '12', 10), 24);

      const cacheKey = `anime:recent-airing:${page}:${limit}`;
      const recentEpisodes = await redisCache.getOrSet(
        cacheKey,
        async () => {
          const base = await AniListProvider.getRecentAiringEpisodes(page, limit);
          if (page !== 1) return base;

          const synced = await episodeSyncService.getRecentCatalogEpisodes(limit).catch(() => []);
          if (synced.length === 0) return base;

          const syncedByKey = new Map(synced.map((s) => [`${s.anilistId}:${s.episodeNumber}`, s]));
          const seen = new Set<string>();
          const merged: RecentAiredEpisodeItem[] = [];

          for (const ep of base) {
            const key = `${ep.anilistId}:${ep.episode}`;
            seen.add(key);
            const s = syncedByKey.get(key);
            merged.push(
              s
                ? {
                    ...ep,
                    seasonNumber: s.seasonNumber,
                    thumbnail: ep.thumbnail || s.thumbnailUrl || s.posterUrl,
                    poster: ep.poster || s.posterUrl,
                  }
                : ep
            );
          }

          for (const s of synced) {
            const key = `${s.anilistId}:${s.episodeNumber}`;
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push({
              id: s.airingAt + s.episodeNumber,
              anilistId: s.anilistId,
              routeId: s.routeId,
              title: s.animeTitle,
              episode: s.episodeNumber,
              seasonNumber: s.seasonNumber,
              airingAt: s.airingAt,
              timeAgoText: 'Just aired',
              thumbnail: s.thumbnailUrl || s.posterUrl,
              poster: s.posterUrl,
              duration: '24m',
              hasSub: true,
              hasDub: false,
            });
          }

          return merged
            .sort((a, b) => b.airingAt - a.airingAt)
            .slice(0, limit);
        },
        FOUR_DAYS_SECONDS // 4 days shared Redis TTL (busted by episode-sync on new drops)
      );

      res.json({
        success: true,
        data: recentEpisodes,
      });
    } catch (err) {
      console.error('[AnimeController.getRecentAiring] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch recent airing episodes.',
      });
    }
  }

  /**
   * GET /api/anime/notifications/recent?limit=20
   * Returns newly available episode notifications (unique per episode).
   */
  public static async getRecentEpisodeNotifications(req: Request, res: Response): Promise<void> {
    try {
      const limit = Math.min(Math.max(parseInt((req.query.limit as string) || '20', 10), 1), 50);
      const items = await episodeSyncService.getRecentNotifications(limit);
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
      res.json({
        success: true,
        data: items,
      });
    } catch (err) {
      console.error('[AnimeController.getRecentEpisodeNotifications] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to load recent episode notifications.',
      });
    }
  }

  /**
   * GET /api/anime/sync/status
   * Returns live episode scheduler & durable queue summary.
   */
  public static async getEpisodeSyncStatus(_req: Request, res: Response): Promise<void> {
    try {
      const summary = await episodeSyncService.getStatus();
      res.json({
        success: true,
        data: summary,
      });
    } catch (err) {
      console.error('[AnimeController.getEpisodeSyncStatus] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve episode sync status.',
      });
    }
  }

  /**
   * GET /api/anime/schedule?start=&end=&page=&limit=
   * Returns weekly airing schedule between start and end timestamps.
   */
  public static async getWeeklySchedule(req: Request, res: Response): Promise<void> {
    try {
      // Quantize omitted default timestamps to 5-minute buckets so requests don't bust cache every second
      const bucketNow = Math.floor(Date.now() / 1000 / 300) * 300;
      const start = req.query.start ? parseInt(req.query.start as string, 10) : bucketNow - 3 * 86400;
      const end = req.query.end ? parseInt(req.query.end as string, 10) : bucketNow + 4 * 86400;
      const page = parseInt((req.query.page as string) || '1', 10);
      const limit = Math.min(parseInt((req.query.limit as string) || '50', 10), 50);

      const cacheKey = `anime:weekly-schedule:${start}:${end}:${page}:${limit}`;
      const scheduleResult = await redisCache.getOrSet(
        cacheKey,
        async () => {
          return AniListProvider.getWeeklyAiringSchedule(start, end, page, limit);
        },
        FOUR_DAYS_SECONDS // 4 days shared Redis TTL (345,600s)
      );

      res.json({
        success: true,
        data: {
          start,
          end,
          timezone: 'UTC',
          items: scheduleResult.items,
          total: scheduleResult.total,
        },
      });
    } catch (err) {
      console.error('[AnimeController.getWeeklySchedule] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to fetch weekly airing schedule.',
      });
    }
  }

  /**
   * GET /api/anime/logos?ids=21,1735,21175
   * Resolves genuine TMDB transparent logos for a batch of AniList anime IDs.
   */
  public static async getBatchLogos(req: Request, res: Response): Promise<void> {
    try {
      const rawIds = req.query.ids;
      if (!rawIds || (typeof rawIds !== 'string' && !Array.isArray(rawIds))) {
        res.status(400).json({
          success: false,
          error: 'Missing query parameter "ids". Provide comma-separated positive integer AniList IDs.',
        });
        return;
      }

      const idStrings = (Array.isArray(rawIds) ? rawIds.join(',') : String(rawIds))
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const numericIds = idStrings.map(Number).filter((n) => Number.isInteger(n) && n > 0);

      if (numericIds.length === 0) {
        res.status(400).json({
          success: false,
          error: 'All IDs must be positive integers.',
        });
        return;
      }

      const MAX_BATCH = 30;
      const idsToResolve = numericIds.slice(0, MAX_BATCH);

      const batchKey = [...idsToResolve].sort((a, b) => a - b).join(',');
      const cacheKey = `anime:logos:batch:v10:${batchKey}`;

      const results = await redisCache.getOrSet(
        cacheKey,
        async () => {
          return LogoResolverService.resolveBatchLogos(idsToResolve);
        },
        FOUR_DAYS_SECONDS // 4 days shared Redis TTL (345,600s)
      );

      res.json({
        success: true,
        data: results,
      });
    } catch (err) {
      console.error('[AnimeController.getBatchLogos] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to resolve batch anime logos.',
      });
    }
  }

  /**
   * GET /api/anime/:anilistId/external-ids
   * Resolves AniList ID, MAL ID, TMDB ID, IMDb ID, and OMDb ID.
   */
  public static async getExternalIds(req: Request, res: Response): Promise<void> {
    try {
      const idParam = Array.isArray(req.params.anilistId) ? req.params.anilistId[0] : req.params.anilistId;
      const anilistId = parseInt(idParam || '', 10);
      if (isNaN(anilistId) || anilistId <= 0) {
        res.status(400).json({
          success: false,
          error: 'Invalid anime ID parameter.',
        });
        return;
      }

      const extIds = await ExternalIdResolverService.resolve(anilistId);
      if (!extIds) {
        res.status(404).json({
          success: false,
          error: `External IDs for anime ID ${anilistId} could not be resolved.`,
        });
        return;
      }

      res.json({
        success: true,
        data: extIds,
      });
    } catch (err) {
      console.error(`[AnimeController.getExternalIds] Error for ID ${req.params.anilistId}:`, err);
      res.status(500).json({
        success: false,
        error: 'Failed to resolve anime external IDs.',
      });
    }
  }

  /**
   * GET /api/anime/:anilistId/logo
   * Resolves genuine TMDB transparent PNG logo for a single anime.
   */
  public static async getLogo(req: Request, res: Response): Promise<void> {
    try {
      const idParam = Array.isArray(req.params.anilistId) ? req.params.anilistId[0] : req.params.anilistId;
      const anilistId = parseInt(idParam || '', 10);
      if (isNaN(anilistId) || anilistId <= 0) {
        res.status(400).json({
          success: false,
          error: 'Invalid anime ID parameter.',
        });
        return;
      }

      const logo = await LogoResolverService.resolveLogo(anilistId);
      if (!logo) {
        res.status(404).json({
          success: false,
          error: `Transparent TMDB logo for anime ID ${anilistId} was not found.`,
          data: null,
        });
        return;
      }

      res.json({
        success: true,
        data: logo,
      });
    } catch (err) {
      console.error(`[AnimeController.getLogo] Error for ID ${req.params.anilistId}:`, err);
      res.status(500).json({
        success: false,
        error: 'Failed to resolve anime logo.',
      });
    }
  }

  /**
   * GET /api/anime/:anilistId/artwork
   */
  public static async getArtwork(req: Request, res: Response): Promise<void> {
    try {
      const idParam = Array.isArray(req.params.anilistId) ? req.params.anilistId[0] : req.params.anilistId;
      const anilistId = parseInt(idParam || '', 10);
      if (isNaN(anilistId) || anilistId <= 0) {
        res.status(400).json({
          success: false,
          error: 'Invalid anime ID parameter.',
        });
        return;
      }

      const artwork = await AnimeResolverService.resolveArtwork(anilistId);
      if (!artwork) {
        res.status(404).json({
          success: false,
          error: `Artwork for anime ID ${anilistId} was not found.`,
        });
        return;
      }

      res.json({
        success: true,
        data: artwork,
      });
    } catch (err) {
      console.error(`[AnimeController.getArtwork] Error for ID ${req.params.anilistId}:`, err);
      res.status(500).json({
        success: false,
        error: 'Failed to resolve anime artwork.',
      });
    }
  }

  /**
   * GET /api/anime/:anilistId/episodes
   * Retrieves verified episode catalogue without fabricated cards or fake filler tags.
   */
  public static async getEpisodes(req: Request, res: Response): Promise<void> {
    try {
      const idParam = Array.isArray(req.params.anilistId) ? req.params.anilistId[0] : req.params.anilistId;
      const anilistId = parseInt(idParam || '', 10);
      if (isNaN(anilistId) || anilistId <= 0) {
        res.status(400).json({
          success: false,
          error: 'Invalid anime ID parameter.',
        });
        return;
      }

      const catalogue = await EpisodeResolverService.resolveEpisodes(anilistId);
      if (!catalogue) {
        res.status(404).json({
          success: false,
          error: `Episode catalogue for anime ID ${anilistId} could not be resolved.`,
        });
        return;
      }

      res.json({
        success: true,
        data: catalogue,
      });
    } catch (err) {
      console.error(`[AnimeController.getEpisodes] Error for ID ${req.params.anilistId}:`, err);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve episode catalogue.',
      });
    }
  }

  /**
   * GET /api/anime/providers/status
   * Returns live health and circuit breaker status for all metadata providers and cache.
   */
  public static async getProviderStatus(_req: Request, res: Response): Promise<void> {
    try {
      const redisHealth = await redisCache.getHealth();
      res.json({
        success: true,
        data: {
          cache: redisHealth,
          providers: {
            anilist: {
              name: 'AniList GraphQL',
              endpoint: 'https://graphql.anilist.co',
              configured: true,
              circuitBreaker: anilistBreaker.getStatus(),
            },
            mal: {
              name: 'MyAnimeList API v2 (Official)',
              endpoint: 'https://api.myanimelist.net/v2',
              configured: Boolean(config.malClientId),
              circuitBreaker: malBreaker.getStatus(),
            },
            tmdb: {
              name: 'The Movie Database (TMDB)',
              endpoint: 'https://api.themoviedb.org/3',
              configured: Boolean(config.tmdbApiKey || config.tmdbReadAccessToken),
              circuitBreaker: tmdbBreaker.getStatus(),
            },
          },
          circuitBreakers: {
            anilist: anilistBreaker.getStatus(),
            mal: malBreaker.getStatus(),
            tmdb: tmdbBreaker.getStatus(),
          },
        },
      });
    } catch (err) {
      res.status(500).json({ success: false, error: 'Failed to retrieve provider status.' });
    }
  }

  /**
   * GET /api/anime/:anilistId
   */
  public static async getById(req: Request, res: Response): Promise<void> {
    try {
      const idParam = Array.isArray(req.params.anilistId) ? req.params.anilistId[0] : req.params.anilistId;
      const anilistId = parseInt(idParam || '', 10);
      if (isNaN(anilistId) || anilistId <= 0) {
        res.status(400).json({
          success: false,
          error: 'Invalid anime ID parameter.',
        });
        return;
      }

      const resolved = await AnimeResolverService.resolveById(anilistId);
      if (!resolved) {
        res.status(404).json({
          success: false,
          error: `Anime with AniList ID ${anilistId} was not found.`,
        });
        return;
      }

      res.json({
        success: true,
        data: resolved,
      });
    } catch (err) {
      console.error(`[AnimeController.getById] Error:`, err);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve anime details.',
      });
    }
  }

  private static parsePositiveIdParam(rawParam: string | string[] | undefined): number | null {
    const raw = Array.isArray(rawParam) ? rawParam[0] : rawParam;
    if (!raw || !/^\d+$/.test(raw.trim())) return null;
    const parsed = Number.parseInt(raw.trim(), 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  /**
   * GET /api/anime/:anilistId/community?malId=
   * Returns independent external platform favourite counts, real 7Anime likes, and external text reviews.
   */
  public static async getCommunity(req: AuthenticatedRequest, res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const anilistId = AnimeController.parsePositiveIdParam(req.params.anilistId);
    if (!anilistId) {
      res.status(400).json({ success: false, error: 'Valid numeric anime ID is required.' });
      return;
    }

    const rawMalId = typeof req.query.malId === 'string' && /^\d+$/.test(req.query.malId.trim())
      ? Number.parseInt(req.query.malId.trim(), 10)
      : null;

    try {
      const community = await communityService.getAnimeCommunity(anilistId, {
        malId: rawMalId,
        userId: req.user?.id,
        accessToken: req.accessToken,
      });
      res.json({ success: true, data: community });
    } catch (err) {
      console.error('[AnimeController.getCommunity] Error:', err);
      res.status(500).json({ success: false, error: 'Failed to load anime community data.' });
    }
  }

  /**
   * GET /api/anime/:anilistId/reviews?malId=&page=&perPage=
   */
  public static async getReviews(req: Request, res: Response): Promise<void> {
    const anilistId = AnimeController.parsePositiveIdParam(req.params.anilistId);
    if (!anilistId) {
      res.status(400).json({ success: false, error: 'Valid numeric anime ID is required.' });
      return;
    }

    const page = typeof req.query.page === 'string' ? Number.parseInt(req.query.page, 10) || 1 : 1;
    const perPage = typeof req.query.perPage === 'string' ? Number.parseInt(req.query.perPage, 10) || 20 : 20;
    const rawMalId = typeof req.query.malId === 'string' && /^\d+$/.test(req.query.malId.trim())
      ? Number.parseInt(req.query.malId.trim(), 10)
      : null;

    try {
      const data = await communityService.getExternalReviews(anilistId, {
        malId: rawMalId,
        page,
        perPage,
      });
      res.json({ success: true, data });
    } catch (err) {
      console.error('[AnimeController.getReviews] Error:', err);
      res.status(500).json({ success: false, error: 'Failed to load external reviews.' });
    }
  }

  /**
   * GET /api/anime/:anilistId/likes
   */
  public static async getLikes(req: AuthenticatedRequest, res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const anilistId = AnimeController.parsePositiveIdParam(req.params.anilistId);
    if (!anilistId) {
      res.status(400).json({ success: false, error: 'Valid numeric anime ID is required.' });
      return;
    }

    try {
      const likes = await supabaseService.getAnimeLikesState(anilistId, req.user?.id, req.accessToken);
      res.json({
        success: true,
        data: {
          animeId: likes.animeId,
          likeCount: likes.likeCount,
          userLiked: likes.userLiked,
          ...(typeof likes.available === 'boolean' ? { available: likes.available } : {}),
          ...(likes.errorCode ? { errorCode: likes.errorCode } : {}),
          ...(likes.unavailableReason ? { unavailableReason: likes.unavailableReason } : {}),
        },
      });
    } catch (err) {
      console.error('[AnimeController.getLikes] Error:', err);
      res.status(500).json({ success: false, error: 'Failed to fetch anime likes.', errorCode: 'DATABASE_ERROR' });
    }
  }

  /**
   * POST /api/anime/:anilistId/like
   */
  public static async likeAnime(req: AuthenticatedRequest, res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: 'Authentication required to like an anime.',
        errorCode: 'AUTH_REQUIRED',
      });
      return;
    }

    const anilistId = AnimeController.parsePositiveIdParam(req.params.anilistId);
    if (!anilistId) {
      res.status(400).json({
        success: false,
        error: 'Valid numeric anime ID is required.',
        errorCode: 'INVALID_LIKE_REQUEST',
      });
      return;
    }

    const result = await supabaseService.likeAnime(anilistId, req.user.id, req.accessToken);
    if (!result.success || !result.state) {
      res.status(result.statusCode || 500).json({
        success: false,
        error: result.error || 'Failed to save anime like.',
        ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      });
      return;
    }

    res.json({ success: true, data: result.state });
  }

  /**
   * DELETE /api/anime/:anilistId/like
   */
  public static async unlikeAnime(req: AuthenticatedRequest, res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: 'Authentication required to unlike an anime.',
        errorCode: 'AUTH_REQUIRED',
      });
      return;
    }

    const anilistId = AnimeController.parsePositiveIdParam(req.params.anilistId);
    if (!anilistId) {
      res.status(400).json({
        success: false,
        error: 'Valid numeric anime ID is required.',
        errorCode: 'INVALID_LIKE_REQUEST',
      });
      return;
    }

    const result = await supabaseService.unlikeAnime(anilistId, req.user.id, req.accessToken);
    if (!result.success || !result.state) {
      res.status(result.statusCode || 500).json({
        success: false,
        error: result.error || 'Failed to remove anime like.',
        ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      });
      return;
    }

    res.json({ success: true, data: result.state });
  }
}
