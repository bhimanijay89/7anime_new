import { Router } from 'express';
import { AnimeController } from '../controllers/anime.controller.js';
import { httpCacheMiddleware } from '../middleware/httpCache.middleware.js';
import { optionalAuth, requireAuth } from '../middleware/auth.middleware.js';
import { createRateLimitMiddleware } from '../middleware/rateLimit.middleware.js';

export const animeRouter = Router();

const communityReadLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'anime:community:read',
});

const likesMutationLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 30,
  keyPrefix: 'anime:likes:write',
});

// Provider, Sync & Circuit Breaker Health Status (Live, non-cached)
animeRouter.get('/providers/status', AnimeController.getProviderStatus);
animeRouter.get('/sync/status', AnimeController.getEpisodeSyncStatus);

// Real Native Likes & User-Aware Community Endpoints (Live, never shared-CDN cached)
animeRouter.get('/:anilistId/community', communityReadLimit, optionalAuth, AnimeController.getCommunity);
animeRouter.get('/:anilistId/likes', communityReadLimit, optionalAuth, AnimeController.getLikes);
animeRouter.post('/:anilistId/like', requireAuth, likesMutationLimit, AnimeController.likeAnime);
animeRouter.delete('/:anilistId/like', requireAuth, likesMutationLimit, AnimeController.unlikeAnime);

// Apply L4 CDN / HTTP Cache with ETag support to public metadata routes
animeRouter.use(httpCacheMiddleware({
  maxAgeSec: 1800, // 30 minutes client browser cache
  sMaxAgeSec: 3600, // 1 hour shared edge/CDN cache
  staleWhileRevalidateSec: 86400, // 24 hours SWR window
}));

// External written anime reviews (Redis + HTTP cacheable, non-user-specific)
animeRouter.get('/:anilistId/reviews', communityReadLimit, AnimeController.getReviews);

// Recent episode release notifications
animeRouter.get('/notifications/recent', AnimeController.getRecentEpisodeNotifications);

// Real Recently Aired Episodes
animeRouter.get('/recent-airing', AnimeController.getRecentAiring);

// Weekly Airing Schedule
animeRouter.get('/schedule', AnimeController.getWeeklySchedule);

// Shared homepage sections feed (cached in Redis for 4 days across all visitors)
animeRouter.get('/feed', AnimeController.getHomepageFeed);

// Search anime catalog
animeRouter.get('/search', AnimeController.search);

// Trending anime
animeRouter.get('/trending', AnimeController.getTrending);

// Batch logo resolution
animeRouter.get('/logos', AnimeController.getBatchLogos);

// Single anime external IDs (AniList, MAL, TMDB, IMDb, OMDb)
animeRouter.get('/:anilistId/external-ids', AnimeController.getExternalIds);

// Single anime genuine transparent TMDB logo
animeRouter.get('/:anilistId/logo', AnimeController.getLogo);

// Single anime artwork breakdown
animeRouter.get('/:anilistId/artwork', AnimeController.getArtwork);

// Single anime verified real episode catalogue
animeRouter.get('/:anilistId/episodes', AnimeController.getEpisodes);

// Single anime full resolved details
animeRouter.get('/:anilistId', AnimeController.getById);
