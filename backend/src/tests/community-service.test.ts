import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { User } from '@supabase/supabase-js';
import {
  CommunityService,
  COMMUNITY_FAVOURITES_TTL_SECONDS,
  COMMUNITY_REVIEWS_TTL_SECONDS,
  MAL_REVIEWS_LIMITATION,
  communityFavouritesAniListKey,
  communityFavouritesMalKey,
  communityReviewsAniListKey,
  type CommunityCacheAdapter,
} from '../services/community/community.service.js';
import { animeRouter } from '../routes/anime.route.js';
import { supabaseService } from '../services/supabase/supabase.service.js';
import { createRateLimitMiddleware } from '../middleware/rateLimit.middleware.js';

function createMemoryTestCache() {
  const store = new Map<string, { value: unknown; ttlSeconds: number }>();
  const cache: CommunityCacheAdapter = {
    async get<T>(key: string): Promise<T | null> {
      const hit = store.get(key);
      return hit ? (hit.value as T) : null;
    },
    async set<T>(key: string, value: T, ttlSeconds: number): Promise<boolean> {
      store.set(key, { value, ttlSeconds });
      return true;
    },
  };
  return { store, cache };
}

test('CommunityService separates external favourites, caches with Redis TTL keys, and avoids duplicate calls', async () => {
  const { store, cache } = createMemoryTestCache();
  let anilistCalls = 0;
  let malCalls = 0;

  const service = new CommunityService(cache, {
    async fetchAniListReviews(anilistId) {
      anilistCalls += 1;
      return {
        available: true,
        malId: 52991,
        favourites: 18420,
        reviews: [
          {
            id: 'anilist-101',
            externalReviewId: 101,
            source: 'anilist',
            author: 'ReviewerOne',
            authorAvatar: 'https://s4.anilist.co/avatar.png',
            summary: 'Measured pacing and standout OST.',
            body: 'Full thoughtful critique text from AniList.',
            score: 92,
            createdAt: '2024-04-01T00:00:00.000Z',
            reviewUrl: 'https://anilist.co/review/101',
          },
        ],
        total: 1,
      };
    },
    async fetchMalFavourites(malId) {
      malCalls += 1;
      assert.equal(malId, 52991);
      return 31250;
    },
    async resolveExternalIds() {
      return { malId: 52991 };
    },
    async getLikesState(animeId) {
      return { animeId, likeCount: 7, userLiked: true };
    },
  });

  const first = await service.getAnimeCommunity(154587, { userId: 'user-1' });
  assert.equal(anilistCalls, 1, 'Cold fetch should issue only 1 AniList GraphQL request');
  assert.equal(malCalls, 1);
  assert.equal(first.favourites.anilistFavourites, 18420);
  assert.equal(first.favourites.malFavourites, 31250);
  assert.equal(first.likes.likeCount, 7);
  assert.equal(first.likes.userLiked, true);
  assert.equal(first.reviews.reviews.length, 1);
  assert.equal(first.reviews.sources.anilist.count, 1);
  assert.equal(first.reviews.sources.myanimelist.count, 0);
  assert.equal(first.reviews.sources.myanimelist.limitation, MAL_REVIEWS_LIMITATION);

  // Check exact cache keys & TTL configuration
  assert.equal(store.get(communityReviewsAniListKey(154587, 1))?.ttlSeconds, COMMUNITY_REVIEWS_TTL_SECONDS);
  assert.equal(store.get(communityFavouritesAniListKey(154587))?.ttlSeconds, COMMUNITY_FAVOURITES_TTL_SECONDS);
  assert.equal(store.get(communityFavouritesMalKey(52991))?.ttlSeconds, COMMUNITY_FAVOURITES_TTL_SECONDS);

  // Second request hits Redis cache with zero additional external API requests
  const second = await service.getAnimeCommunity(154587, { userId: 'user-1' });
  assert.equal(anilistCalls, 1);
  assert.equal(malCalls, 1);
  assert.equal(second.favourites.anilistFavourites, 18420);
  assert.equal(second.favourites.malFavourites, 31250);
});

test('CommunityService handles external API failure gracefully without caching broken responses', async () => {
  const { store, cache } = createMemoryTestCache();
  let shouldFail = true;

  const service = new CommunityService(cache, {
    async fetchAniListReviews() {
      if (shouldFail) {
        return {
          available: false,
          malId: null,
          favourites: null,
          reviews: [],
          total: 0,
          error: 'Upstream timeout',
        };
      }
      return {
        available: true,
        malId: null,
        favourites: 450,
        reviews: [],
        total: 0,
      };
    },
    async fetchMalFavourites() {
      return null;
    },
    async resolveExternalIds() {
      return null;
    },
    async getLikesState(animeId) {
      return { animeId, likeCount: 0, userLiked: false };
    },
  });

  const failed = await service.getAnimeCommunity(999);
  assert.equal(failed.reviews.sources.anilist.available, false);
  assert.equal(failed.favourites.anilistFavourites, null);
  assert.equal(failed.favourites.malFavourites, null);
  assert.equal(store.has(communityReviewsAniListKey(999, 1)), false, 'Must not poison Redis on error');

  shouldFail = false;
  const recovered = await service.getAnimeCommunity(999);
  assert.equal(recovered.reviews.sources.anilist.available, true);
  assert.equal(recovered.favourites.anilistFavourites, 450);
});

test('Rate limit middleware enforces window caps and returns HTTP 429', () => {
  const mw = createRateLimitMiddleware({
    windowMs: 60_000,
    maxRequests: 2,
    keyPrefix: 'test',
  });

  let nextCalls = 0;
  let lastStatus = 200;
  const fakeReq = { ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } } as any;
  const fakeRes = {
    setHeader() {},
    status(code: number) {
      lastStatus = code;
      return this;
    },
    json() {},
  } as any;

  mw(fakeReq, fakeRes, () => { nextCalls += 1; });
  mw(fakeReq, fakeRes, () => { nextCalls += 1; });
  mw(fakeReq, fakeRes, () => { nextCalls += 1; });

  assert.equal(nextCalls, 2);
  assert.equal(lastStatus, 429);
});

test('Anime community & likes HTTP routes work without clearance cookie, enforce auth, validate IDs, prevent duplicate likes, and persist across requests', async () => {
  const likesDb = new Set<string>();
  const origVerify = supabaseService.verifyUserToken.bind(supabaseService);
  const origGetLikes = supabaseService.getAnimeLikesState.bind(supabaseService);
  const origLike = supabaseService.likeAnime.bind(supabaseService);
  const origUnlike = supabaseService.unlikeAnime.bind(supabaseService);

  supabaseService.verifyUserToken = async (token: string) => {
    if (token === 'valid-jwt-alice') {
      return {
        id: 'alice-uuid',
        email: 'alice@example.com',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        app_metadata: { provider: 'email' },
      } as User;
    }
    return null;
  };
  supabaseService.getAnimeLikesState = async (animeId: number, userId?: string) => {
    let likeCount = 0;
    for (const k of likesDb) {
      if (k.endsWith(`:${animeId}`)) likeCount += 1;
    }
    return {
      animeId,
      likeCount,
      userLiked: Boolean(userId && likesDb.has(`${userId}:${animeId}`)),
    };
  };
  supabaseService.likeAnime = async (animeId: number, userId: string) => {
    // Set simulates UNIQUE (user_id, anime_id) constraint
    likesDb.add(`${userId}:${animeId}`);
    const state = await supabaseService.getAnimeLikesState(animeId, userId);
    return { success: true, state };
  };
  supabaseService.unlikeAnime = async (animeId: number, userId: string) => {
    likesDb.delete(`${userId}:${animeId}`);
    const state = await supabaseService.getAnimeLikesState(animeId, userId);
    return { success: true, state };
  };

  const app = express();
  app.use(express.json());
  app.use('/api/anime', animeRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/api/anime`;

  try {
    // 1. Public likes count lookup works without any clearance cookie; invalid ID -> 400
    const badRes = await fetch(`${baseUrl}/abc/likes`);
    assert.equal(badRes.status, 400);

    // 2. Unauthenticated POST /like -> 401
    const unauthRes = await fetch(`${baseUrl}/154587/like`, { method: 'POST' });
    assert.equal(unauthRes.status, 401);

    // 3. Authenticated POST /like + duplicate POST (must NOT increment count twice)
    const likeRes1 = await fetch(`${baseUrl}/154587/like`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-jwt-alice' },
    });
    assert.equal(likeRes1.status, 200);
    const likeJson1 = await likeRes1.json() as any;
    assert.deepEqual(likeJson1.data, { animeId: 154587, likeCount: 1, userLiked: true });

    const likeRes2 = await fetch(`${baseUrl}/154587/like`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-jwt-alice' },
    });
    assert.equal(likeRes2.status, 200);
    const likeJson2 = await likeRes2.json() as any;
    assert.deepEqual(likeJson2.data, { animeId: 154587, likeCount: 1, userLiked: true });

    // 4. Subsequent GET /likes reflects persisted DB state
    const getLikesRes = await fetch(`${baseUrl}/154587/likes`, {
      headers: { Authorization: 'Bearer valid-jwt-alice' },
    });
    const getLikesJson = await getLikesRes.json() as any;
    assert.deepEqual(getLikesJson.data, { animeId: 154587, likeCount: 1, userLiked: true });

    // 5. Authenticated DELETE /like unlikes cleanly
    const unlikeRes = await fetch(`${baseUrl}/154587/like`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer valid-jwt-alice' },
    });
    assert.equal(unlikeRes.status, 200);
    const unlikeJson = await unlikeRes.json() as any;
    assert.deepEqual(unlikeJson.data, { animeId: 154587, likeCount: 0, userLiked: false });
  } finally {
    supabaseService.verifyUserToken = origVerify;
    supabaseService.getAnimeLikesState = origGetLikes;
    supabaseService.likeAnime = origLike;
    supabaseService.unlikeAnime = origUnlike;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('SupabaseService.classifyLikesError maps missing table, auth, RLS, validation, and connection failures accurately', async () => {
  assert.deepEqual(
    {
      statusCode: supabaseService.classifyLikesError({ code: 'PGRST205', message: 'Could not find the table' }).statusCode,
      errorCode: supabaseService.classifyLikesError({ code: 'PGRST205', message: 'Could not find the table' }).errorCode,
    },
    { statusCode: 503, errorCode: 'LIKES_TABLE_NOT_MIGRATED' }
  );

  assert.equal(
    supabaseService.classifyLikesError({ code: '42P01', message: 'relation "public.anime_likes" does not exist' }).errorCode,
    'LIKES_TABLE_NOT_MIGRATED'
  );
  assert.equal(
    supabaseService.classifyLikesError({ code: '42501', message: 'new row violates row-level security policy' }).statusCode,
    403
  );
  assert.equal(
    supabaseService.classifyLikesError({ code: 'PGRST301', message: 'JWT expired' }).statusCode,
    401
  );
  assert.equal(
    supabaseService.classifyLikesError({ code: '22P02', message: 'invalid input syntax for type uuid' }).statusCode,
    400
  );
  assert.equal(
    supabaseService.classifyLikesError(new TypeError('fetch failed')).statusCode,
    503
  );
  assert.equal(
    supabaseService.classifyLikesError({ code: 'XX000', message: 'internal error' }).statusCode,
    500
  );
  assert.equal(
    supabaseService.classifyLikesError({ message: '' }, 401).errorCode,
    'AUTH_SESSION_INVALID'
  );
  assert.equal(
    supabaseService.classifyLikesError({ message: '' }, 403).errorCode,
    'LIKES_PERMISSION_DENIED'
  );
  assert.equal(
    supabaseService.classifyLikesError({ message: 'Invalid API key' }, 401).errorCode,
    'SUPABASE_NOT_CONFIGURED'
  );
});

test('SupabaseService enforces authenticated JWT scope on likes and rejects missing token writes safely', async () => {
  const missingTokenLike = await supabaseService.likeAnime(
    154587,
    '11111111-1111-4111-8111-111111111111'
  );
  assert.equal(missingTokenLike.success, false);
  assert.equal(missingTokenLike.statusCode, 401);
  assert.equal(missingTokenLike.errorCode, 'AUTH_SESSION_INVALID');

  const missingTokenUnlike = await supabaseService.unlikeAnime(
    154587,
    '11111111-1111-4111-8111-111111111111'
  );
  assert.equal(missingTokenUnlike.success, false);
  assert.equal(missingTokenUnlike.statusCode, 401);
  assert.equal(missingTokenUnlike.errorCode, 'AUTH_SESSION_INVALID');
});
