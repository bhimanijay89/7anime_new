import { useCallback, useEffect, useState } from 'react';
import type { AnimeCommunityResponse, AnimeLikeState } from '@7anime/shared';
import { ApiRequestError, apiClient } from '@/src/services/apiClient';
import { useApp } from '@/src/context/AppContext';

interface SharedCommunityEntry {
  data: AnimeCommunityResponse | null;
  loading: boolean;
  error: string | null;
  liking: boolean;
  likeDiagnostic: string | null;
  likeErrorCode: string | null;
  fetchedAt: number;
  listeners: Set<() => void>;
}

const COMMUNITY_STORE_MAX = 80;
const COMMUNITY_FRESH_MS = 60_000;
const communityStore = new Map<string, SharedCommunityEntry>();
const inFlightRequests = new Map<string, Promise<void>>();

function getStoreKey(animeId: number, userKey: string): string {
  return `${animeId}::${userKey}`;
}

function getOrCreateEntry(key: string): SharedCommunityEntry {
  let entry = communityStore.get(key);
  if (entry) return entry;
  if (communityStore.size >= COMMUNITY_STORE_MAX) {
    const oldest = communityStore.keys().next().value;
    if (oldest !== undefined) communityStore.delete(oldest);
  }
  entry = {
    data: null,
    loading: false,
    error: null,
    liking: false,
    likeDiagnostic: null,
    likeErrorCode: null,
    fetchedAt: 0,
    listeners: new Set(),
  };
  communityStore.set(key, entry);
  return entry;
}

function notifyEntry(entry: SharedCommunityEntry) {
  for (const listener of entry.listeners) {
    listener();
  }
}

export function resetCommunityStoreForTests(): void {
  communityStore.clear();
  inFlightRequests.clear();
}

export function syncCommunityLikeFromServer(
  animeId: number,
  serverLikes: AnimeLikeState,
  userId?: string
): void {
  if (!Number.isInteger(animeId) || animeId <= 0) return;
  const targetKeys = new Set<string>([
    getStoreKey(animeId, 'anon'),
    ...(userId ? [getStoreKey(animeId, userId)] : []),
  ]);
  for (const key of communityStore.keys()) {
    if (key.startsWith(`${animeId}::`)) {
      targetKeys.add(key);
    }
  }

  for (const key of targetKeys) {
    const existing = communityStore.get(key);
    if (!existing) continue;
    if (existing.data) {
      existing.data = {
        ...existing.data,
        likes: serverLikes,
      };
    }
    existing.likeDiagnostic = null;
    existing.likeErrorCode = null;
    existing.fetchedAt = Date.now();
    notifyEntry(existing);
  }
}

/**
 * Shared hook that loads real external favourites (AniList / MAL),
 * external text reviews, and real database-backed 7Anime likes for an anime.
 * Deduplicates concurrent callers (e.g. WatchAnimeMeta + WatchCommentsSection)
 * and performs optimistic like toggles with rollback on backend failure.
 */
export function useAnimeCommunity(
  anilistIdInput: string | number | null | undefined,
  malIdInput?: number | null,
  routeIdInput?: string
) {
  const { user, setAuthOpen, queueAuthAction, syncLikedState, showToast } = useApp();
  const parsedId = Number(anilistIdInput);
  const animeId = Number.isInteger(parsedId) && parsedId > 0 ? parsedId : 0;
  const userKey = user?.id && apiClient.isAuthenticated() ? user.id : 'anon';
  const storeKey = animeId > 0 ? getStoreKey(animeId, userKey) : '';

  const [, setTick] = useState(0);

  const loadCommunity = useCallback(
    async (force = false) => {
      if (!storeKey || animeId <= 0) return;
      const entry = getOrCreateEntry(storeKey);
      if (!force && entry.data && Date.now() - entry.fetchedAt < COMMUNITY_FRESH_MS) {
        return;
      }

      const existing = inFlightRequests.get(storeKey);
      if (existing) {
        await existing;
        return;
      }

      entry.loading = true;
      entry.error = null;
      notifyEntry(entry);

      const reqPromise = (async () => {
        try {
          const data = await apiClient.getAnimeCommunity(animeId, malIdInput);
          entry.data = data;
          entry.fetchedAt = Date.now();
          if (!data) {
            entry.error = 'Community data temporarily unavailable.';
          } else if (data.likes.available === false) {
            entry.likeErrorCode = data.likes.errorCode ?? null;
            entry.likeDiagnostic =
              data.likes.unavailableReason || '7Anime likes service is currently unavailable.';
          } else {
            entry.likeErrorCode = null;
            entry.likeDiagnostic = null;
          }
        } catch (err) {
          entry.error = err instanceof Error ? err.message : 'Failed to load community data.';
        } finally {
          entry.loading = false;
          inFlightRequests.delete(storeKey);
          notifyEntry(entry);
        }
      })();

      inFlightRequests.set(storeKey, reqPromise);
      await reqPromise;
    },
    [animeId, malIdInput, storeKey]
  );

  useEffect(() => {
    if (!storeKey) return;
    const entry = getOrCreateEntry(storeKey);
    const listener = () => setTick((t) => t + 1);
    entry.listeners.add(listener);
    void loadCommunity(false);

    const handleLikeSynced = (evt: Event) => {
      const detail = (evt as CustomEvent<AnimeLikeState | undefined>).detail;
      if (!detail || detail.animeId !== animeId) return;
      if (entry.data) {
        entry.data = {
          ...entry.data,
          likes: detail,
        };
      }
      entry.likeDiagnostic = null;
      entry.likeErrorCode = null;
      entry.fetchedAt = Date.now();
      notifyEntry(entry);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('7anime:like-synced', handleLikeSynced);
    }

    return () => {
      entry.listeners.delete(listener);
      if (typeof window !== 'undefined') {
        window.removeEventListener('7anime:like-synced', handleLikeSynced);
      }
    };
  }, [animeId, loadCommunity, storeKey]);

  const entry = storeKey ? communityStore.get(storeKey) : undefined;
  const community = entry?.data ?? null;
  const loading = Boolean(entry?.loading && !community);
  const error = entry?.error ?? null;
  const liking = Boolean(entry?.liking);
  const likeDiagnostic = entry?.likeDiagnostic ?? null;
  const likeErrorCode = entry?.likeErrorCode ?? null;
  const likesAvailable = community?.likes.available !== false && !likeDiagnostic;

  const toggleLike = useCallback(async () => {
    if (!storeKey || animeId <= 0) return;

    if (!user || !apiClient.isAuthenticated()) {
      queueAuthAction(
        {
          type: 'toggle_like',
          animeId,
          routeId: routeIdInput,
        },
        'Please sign in to like anime.'
      );
      return;
    }

    const currentEntry = getOrCreateEntry(storeKey);
    if (currentEntry.liking) return;

    const prevLikes: AnimeLikeState = currentEntry.data?.likes ?? {
      animeId,
      likeCount: 0,
      userLiked: false,
    };

    const nextLiked = !prevLikes.userLiked;
    const optimisticLikes: AnimeLikeState = {
      animeId,
      likeCount: Math.max(0, prevLikes.likeCount + (nextLiked ? 1 : -1)),
      userLiked: nextLiked,
    };

    currentEntry.liking = true;
    if (currentEntry.data) {
      currentEntry.data = {
        ...currentEntry.data,
        likes: optimisticLikes,
      };
    } else {
      currentEntry.data = {
        animeId,
        malId: malIdInput ?? null,
        favourites: { anilistFavourites: null, malFavourites: null },
        likes: optimisticLikes,
        reviews: {
          animeId,
          malId: malIdInput ?? null,
          reviews: [],
          totalCount: 0,
          sources: {
            anilist: { available: false, count: 0 },
            myanimelist: { available: false, count: 0 },
          },
        },
      };
    }
    notifyEntry(currentEntry);

    try {
      const serverLikes = nextLiked
        ? await apiClient.likeAnime(animeId)
        : await apiClient.unlikeAnime(animeId);
      if (currentEntry.data) {
        currentEntry.data = {
          ...currentEntry.data,
          likes: serverLikes,
        };
      }
      currentEntry.likeDiagnostic = null;
      currentEntry.likeErrorCode = null;
      currentEntry.fetchedAt = Date.now();
      syncLikedState(routeIdInput || String(animeId), serverLikes.userLiked);
    } catch (err) {
      if (currentEntry.data) {
        currentEntry.data = {
          ...currentEntry.data,
          likes: prevLikes,
        };
      }
      const apiErr = err instanceof ApiRequestError ? err : null;
      if (apiErr?.status === 401 || apiErr?.errorCode === 'AUTH_SESSION_INVALID') {
        setAuthOpen(true);
      }
      if (
        apiErr?.errorCode === 'LIKES_TABLE_NOT_MIGRATED' ||
        apiErr?.errorCode === 'DATABASE_CONNECTION_FAILED' ||
        apiErr?.errorCode === 'SUPABASE_NOT_CONFIGURED'
      ) {
        currentEntry.likeErrorCode = apiErr.errorCode;
        currentEntry.likeDiagnostic = apiErr.message;
      } else {
        currentEntry.likeErrorCode = null;
        currentEntry.likeDiagnostic = null;
      }
      const message = err instanceof Error ? err.message : 'Unable to update like right now.';
      showToast(message, 'error');
    } finally {
      currentEntry.liking = false;
      notifyEntry(currentEntry);
    }
  }, [animeId, malIdInput, queueAuthAction, routeIdInput, setAuthOpen, showToast, storeKey, syncLikedState, user]);

  return {
    animeId,
    community,
    loading,
    error,
    liking,
    likesAvailable,
    likeErrorCode,
    likeDiagnostic,
    toggleLike,
    refresh: () => loadCommunity(true),
  };
}
