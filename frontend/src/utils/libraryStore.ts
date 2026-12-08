import type { AnimeTitle } from '@/src/types/anime';
import type { CustomFolder, LibraryEntry, WatchHistoryEntry, WatchStatus } from '@/src/types/user';

export const DEFAULT_POSTER_FALLBACK = '/assets/posters/f382e8b3b01044cf55c0.webp';
export const WATCHLIST_STATUSES: readonly WatchStatus[] = [
  'watching',
  'plan',
  'completed',
  'on_hold',
  'dropped',
];

export interface LibraryState {
  entries: Record<string, LibraryEntry>;
  folders: CustomFolder[];
  history: WatchHistoryEntry[];
  likedIds: string[];
  dislikedIds: string[];
  ratings: Record<string, number>;
  mangaBookmarkedIds: string[];
}

export const INITIAL_LIBRARY_STATE: LibraryState = {
  entries: {},
  folders: [
    { id: 'favorites', name: 'All-Time Favorites', itemIds: [], createdAt: 1700000000000 },
  ],
  history: [],
  likedIds: [],
  dislikedIds: [],
  ratings: {},
  mangaBookmarkedIds: [],
};

export interface WatchStatusMetadataPatch {
  animeId?: number;
  animeTitle?: string;
  posterUrl?: string;
  format?: string;
}

/**
 * Extracts a positive integer AniList/catalog ID from numeric inputs, `${slug}-${id}`,
 * or `${slug}-${id}-${hash}` route identifiers while rejecting `-season-2` / `-part-2` tokens.
 */
export function extractNumericAnimeId(raw?: string | number | null): number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw !== 'string') return null;

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Keep raw string when URI decoding fails
  }

  const clean = decoded.trim().replace(/[?#].*$/, '').replace(/\/+$/, '').trim();
  if (!clean) return null;

  if (/^\d+$/.test(clean)) {
    const n = Number(clean);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  if (/-(season|part|cour|stage)-\d+$/i.test(clean)) {
    return null;
  }

  const suffixedSlug = clean.match(/-(\d+)-(?=[a-z0-9]*[a-z])[a-z0-9]{4,10}$/i);
  if (suffixedSlug) {
    const n = Number(suffixedSlug[1]);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  const trailingId = clean.match(/-(\d+)$/);
  if (trailingId) {
    const n = Number(trailingId[1]);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  return null;
}

/**
 * Produces a readable fallback title from a slug when structured metadata is unavailable.
 */
export function humanizeRouteIdTitle(routeId: string): string {
  const withoutIds = routeId
    .trim()
    .replace(/-\d+-(?=[a-z0-9]*[a-z])[a-z0-9]{4,10}$/i, '')
    .replace(/-\d+$/, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutIds) return `Anime #${extractNumericAnimeId(routeId) ?? routeId}`;
  return withoutIds.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Finds the matching key in `entries` by exact routeId or shared positive numeric animeId.
 */
export function findLibraryEntryKey(
  entries: Record<string, LibraryEntry>,
  routeIdOrId?: string,
  animeIdHint?: number | null
): string | null {
  const clean = typeof routeIdOrId === 'string' ? routeIdOrId.trim() : '';
  if (clean && entries[clean]) {
    return clean;
  }

  if (clean) {
    const normLower = clean.toLowerCase();
    for (const key of Object.keys(entries)) {
      if (key.toLowerCase() === normLower) {
        return key;
      }
    }
  }

  const targetId =
    animeIdHint && Number.isSafeInteger(animeIdHint) && animeIdHint > 0
      ? animeIdHint
      : extractNumericAnimeId(clean);

  if (targetId) {
    for (const [key, entry] of Object.entries(entries)) {
      const entryId =
        entry.animeId && Number.isSafeInteger(entry.animeId) && entry.animeId > 0
          ? entry.animeId
          : extractNumericAnimeId(entry.routeId) ?? extractNumericAnimeId(key);
      if (entryId === targetId) {
        return key;
      }
    }
  }

  return null;
}

export function findLibraryEntry(
  entries: Record<string, LibraryEntry>,
  routeIdOrId?: string,
  animeIdHint?: number | null
): LibraryEntry | undefined {
  const key = findLibraryEntryKey(entries, routeIdOrId, animeIdHint);
  return key ? entries[key] : undefined;
}

/**
 * Builds a complete AnimeTitle render card from saved DB/library metadata
 * when static catalog JSON has no matching entry (e.g. live AniList titles).
 */
export function buildFallbackAnimeTitle(input: {
  routeId: string;
  animeId?: number;
  animeTitle?: string;
  posterUrl?: string;
  format?: string;
}): AnimeTitle | null {
  const cleanRouteId = (input.routeId || '').trim();
  const parsedId =
    input.animeId && Number.isSafeInteger(input.animeId) && input.animeId > 0
      ? input.animeId
      : extractNumericAnimeId(cleanRouteId);

  const cleanTitle = input.animeTitle?.trim();
  if (!cleanRouteId && !parsedId && !cleanTitle) {
    return null;
  }

  const effectiveId = parsedId ?? 0;
  const effectiveRouteId = cleanRouteId || String(effectiveId);
  const title = cleanTitle || (effectiveRouteId ? humanizeRouteIdTitle(effectiveRouteId) : `Anime #${effectiveId}`);
  const slugBase = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const slug = slugBase || effectiveRouteId;

  return {
    id: effectiveId,
    source: 'anilist',
    slug,
    routeId: effectiveRouteId,
    title,
    poster: input.posterUrl?.trim() || DEFAULT_POSTER_FALLBACK,
    banner: null,
    year: null,
    score: null,
    rating: null,
    duration: null,
    status: 'FINISHED',
    type: input.format?.trim() || 'TV',
    genres: [],
    studios: [],
    episodeCount: 0,
    subCount: 0,
    dubCount: 0,
    synopsis: '',
    anilistId: effectiveId > 0 ? effectiveId : null,
  };
}

/**
 * Computes consistent category counts and renderable items from the same resolved dataset
 * so sidebar category badges always equal the displayed items for every watchlist status.
 */
export function resolveLibraryStatusView(
  entries: Record<string, LibraryEntry>,
  lookupAnime: (routeId: string, animeId?: number) => AnimeTitle | undefined
): {
  itemsByStatus: Record<WatchStatus, Array<{ entry: LibraryEntry; anime: AnimeTitle }>>;
  statusCounts: Record<WatchStatus, number>;
  totalCount: number;
} {
  const itemsByStatus: Record<WatchStatus, Array<{ entry: LibraryEntry; anime: AnimeTitle }>> = {
    watching: [],
    plan: [],
    completed: [],
    on_hold: [],
    dropped: [],
  };
  const statusCounts: Record<WatchStatus, number> = {
    watching: 0,
    plan: 0,
    completed: 0,
    on_hold: 0,
    dropped: 0,
  };

  const sorted = Object.values(entries).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  for (const entry of sorted) {
    if (!itemsByStatus[entry.status]) continue;
    const anime = lookupAnime(entry.routeId, entry.animeId) ?? buildFallbackAnimeTitle(entry);
    if (!anime) continue;
    itemsByStatus[entry.status].push({ entry, anime });
    statusCounts[entry.status] += 1;
  }

  const totalCount = WATCHLIST_STATUSES.reduce((sum, st) => sum + statusCounts[st], 0);
  return { itemsByStatus, statusCounts, totalCount };
}

export function setWatchStatus(
  state: LibraryState,
  routeId: string,
  status: WatchStatus,
  now = Date.now(),
  meta?: WatchStatusMetadataPatch
): LibraryState {
  const existingKey = findLibraryEntryKey(state.entries, routeId, meta?.animeId);
  const targetKey = existingKey ?? routeId;
  const prev = state.entries[targetKey];
  const resolvedId = meta?.animeId ?? prev?.animeId ?? extractNumericAnimeId(targetKey) ?? undefined;
  return {
    ...state,
    entries: {
      ...state.entries,
      [targetKey]: {
        routeId: targetKey,
        animeId: resolvedId,
        animeTitle: meta?.animeTitle?.trim() || prev?.animeTitle,
        posterUrl: meta?.posterUrl?.trim() || prev?.posterUrl,
        format: meta?.format?.trim() || prev?.format,
        status,
        progress: prev?.progress ?? 0,
        rating: prev?.rating ?? null,
        folderIds: prev?.folderIds ?? [],
        updatedAt: now,
      },
    },
  };
}

export function removeFromLibrary(state: LibraryState, routeId: string, animeIdHint?: number): LibraryState {
  const targetKey = findLibraryEntryKey(state.entries, routeId, animeIdHint) ?? routeId;
  if (!state.entries[targetKey]) return state;
  const nextEntries = { ...state.entries };
  delete nextEntries[targetKey];
  return {
    ...state,
    entries: nextEntries,
    folders: state.folders.map((f) => ({
      ...f,
      itemIds: f.itemIds.filter((id) => id !== targetKey && id !== routeId),
    })),
  };
}

export function toggleFolderItem(
  state: LibraryState,
  folderId: string,
  routeId: string
): LibraryState {
  return {
    ...state,
    folders: state.folders.map((f) => {
      if (f.id !== folderId) return f;
      const exists = f.itemIds.includes(routeId);
      return {
        ...f,
        itemIds: exists ? f.itemIds.filter((x) => x !== routeId) : [...f.itemIds, routeId],
      };
    }),
  };
}

export function createFolder(
  state: LibraryState,
  name: string,
  initialRouteId?: string,
  now = Date.now()
): LibraryState {
  const trimmed = name.trim();
  if (!trimmed) return state;
  const id = `folder-${now.toString(36)}`;
  const folder: CustomFolder = {
    id,
    name: trimmed,
    itemIds: initialRouteId ? [initialRouteId] : [],
    createdAt: now,
  };
  return {
    ...state,
    folders: [...state.folders, folder],
  };
}

export function recordWatchProgress(
  state: LibraryState,
  entry: Omit<WatchHistoryEntry, 'updatedAt'>,
  now = Date.now()
): LibraryState {
  const filtered = state.history.filter((h) => h.routeId !== entry.routeId);
  const nextHistory: WatchHistoryEntry[] = [
    { ...entry, updatedAt: now },
    ...filtered,
  ].slice(0, 60);

  const prevLib = state.entries[entry.routeId];
  const nextEntries = prevLib
    ? {
        ...state.entries,
        [entry.routeId]: {
          ...prevLib,
          progress: Math.max(prevLib.progress, entry.episode),
          updatedAt: now,
        },
      }
    : state.entries;

  return {
    ...state,
    history: nextHistory,
    entries: nextEntries,
  };
}

export function toggleTitleLike(state: LibraryState, routeId: string): LibraryState {
  const isLiked = state.likedIds.includes(routeId);
  return {
    ...state,
    likedIds: isLiked
      ? state.likedIds.filter((id) => id !== routeId)
      : [routeId, ...state.likedIds],
    dislikedIds: state.dislikedIds.filter((id) => id !== routeId),
  };
}

export function computeWatchTimeMinutes(state: LibraryState): number {
  const fromHistory = state.history.reduce((sum, h) => sum + Math.round(h.positionSec / 60), 0);
  const fromEntries = Object.values(state.entries).reduce(
    (sum, e) => sum + e.progress * 24,
    0
  );
  return Math.max(fromHistory, fromEntries);
}

export function parseImportedLibraryBackup(rawJson: string): Partial<LibraryState> | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    // Support 7Anime export format or simple MAL/AniList array export
    if (Array.isArray(parsed.entries)) {
      const nextEntries: Record<string, LibraryEntry> = {};
      for (const item of parsed.entries) {
        if (item && typeof item === 'object' && 'routeId' in item) {
          const rec = item as LibraryEntry;
          nextEntries[rec.routeId] = rec;
        }
      }
      return { entries: nextEntries };
    }
    if (parsed.entries && typeof parsed.entries === 'object') {
      return {
        entries: parsed.entries as Record<string, LibraryEntry>,
        folders: Array.isArray(parsed.folders) ? (parsed.folders as CustomFolder[]) : undefined,
        history: Array.isArray(parsed.history) ? (parsed.history as WatchHistoryEntry[]) : undefined,
        likedIds: Array.isArray(parsed.likedIds) ? (parsed.likedIds as string[]) : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}
