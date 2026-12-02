/**
 * Unified shared anime metadata types between 7Anime frontend and backend.
 */
export interface AnimeExternalIds {
    anilistId?: number;
    malId?: number;
    tmdbId?: number;
    mediaType?: 'tv' | 'movie';
    tmdbSeasonNumber?: number;
    imdbId?: string;
    omdbId?: string;
}
export interface AnimeLogoResult {
    logoUrl: string;
    aspectRatio: number;
    width: number;
    height: number;
    language: string | null;
    filePath: string;
    animeId?: number;
    provider?: 'tmdb' | 'anilist' | 'mal' | 'custom';
    providerMediaId?: number | string;
    artworkType?: 'official_logo' | 'transparent_title' | 'title_art';
    resolvedAt?: number;
    verificationStatus?: 'verified' | 'unverified' | 'rejected';
    verifiedTitle?: string;
}
export interface AnimeTitles {
    romaji?: string;
    english?: string;
    native?: string;
    synonyms: string[];
}
export interface AnimeRatings {
    anilist?: number;
    mal?: number;
    tmdb?: number;
    imdb?: number;
}
export interface AnimeArtwork {
    poster?: string;
    cover?: string;
    backdrop?: string;
    banner?: string;
    logo?: string;
}
export interface AnimeTrailer {
    source: string;
    key?: string;
    url?: string;
    site?: string;
    type?: string;
    official?: boolean;
}
export interface NextAiringEpisode {
    airingAt: number;
    timeUntilAiring: number;
    episode: number;
}
export interface ResolvedAnime {
    id: string;
    routeId: string;
    externalIds: AnimeExternalIds;
    titles: AnimeTitles;
    description?: string;
    format?: string;
    status?: string;
    season?: string;
    seasonYear?: number;
    startDate?: {
        year?: number;
        month?: number;
        day?: number;
    };
    endDate?: {
        year?: number;
        month?: number;
        day?: number;
    };
    episodes?: number;
    duration?: number;
    genres: string[];
    studios: string[];
    ratings: AnimeRatings;
    artwork: AnimeArtwork;
    trailer?: AnimeTrailer;
    metadataSources: string[];
    popularity?: number;
    isAdult?: boolean;
    nextAiringEpisode?: NextAiringEpisode;
}
export interface ArtworkResolution {
    logo?: string;
    logoSource?: 'tmdb' | 'anilist' | 'none';
    backdrop?: string;
    backdropSource?: 'tmdb' | 'anilist' | 'fallback';
    poster?: string;
    posterSource?: 'anilist' | 'tmdb' | 'mal' | 'fallback';
    banner?: string;
    bannerSource?: 'anilist' | 'tmdb' | 'fallback';
}
export interface AnimeSearchResult {
    items: ResolvedAnime[];
    total: number;
    page: number;
    hasMore: boolean;
}
export type EpisodeClassification = 'CANON' | 'MIXED' | 'FILLER' | 'UNKNOWN';
export interface VerifiedEpisode {
    number: number;
    title?: string;
    overview?: string;
    airDate?: string;
    duration?: number;
    thumbnail?: string;
    isFiller?: boolean;
    classification?: EpisodeClassification;
    classificationSource?: string;
    hasSub?: boolean;
    hasDub?: boolean;
    source: 'tmdb' | 'kitsu' | 'anilist' | 'official' | 'GENERATED_FALLBACK' | 'episode_sync' | string;
    metadataVerified?: boolean;
    isPlayable?: boolean;
    playbackAvailable?: boolean;
    seasonNumber?: number;
    tmdbSeasonNumber?: number;
    tmdbEpisodeNumber?: number;
}
export type CatalogueCompleteness = 'complete' | 'partial' | 'resolving' | 'provider_temporarily_unavailable' | 'mapping_required' | 'metadata_unavailable' | 'not_applicable' | 'unavailable' | 'fallback_generated';
export interface AnimeEpisodeCatalogue {
    anilistId: number;
    totalAnnouncedEpisodes: number | null;
    airedEpisodeCount: number;
    verifiedRecordsCount: number;
    completenessStatus: CatalogueCompleteness;
    nextUpcomingEpisode: NextAiringEpisode | null;
    hasEpisodeList: boolean;
    episodes: VerifiedEpisode[];
    source: string;
    playableEpisodeCount?: number;
}
export interface RecentAiredEpisodeItem {
    id: number;
    anilistId: number;
    routeId: string;
    title: string;
    episode: number;
    seasonNumber?: number;
    airingAt: number;
    timeAgoText?: string;
    thumbnail?: string;
    poster?: string;
    duration?: string;
    hasSub: boolean;
    hasDub: boolean;
    playbackAvailable?: boolean;
}
export interface EpisodeNotificationItem {
    id: string;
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
    createdAt: string;
}
export interface EpisodeSyncStatusSummary {
    enabled: boolean;
    storageMode: 'supabase' | 'file';
    schedulerRunning: boolean;
    lastScheduleRefreshAt: string | null;
    lastWorkerRunAt: string | null;
    counts: {
        scheduled: number;
        synced: number;
        catalogEpisodes: number;
        notifications: number;
    };
}
export interface AiringScheduleItem {
    id: number;
    anilistId: number;
    malId?: number | null;
    routeId: string;
    title: string;
    romajiTitle?: string;
    nativeTitle?: string;
    episode: number;
    airingAt: number;
    timeUntilAiring: number;
    status: 'released' | 'upcoming' | 'delayed';
    poster: string;
    banner?: string | null;
    format?: string;
    genres: string[];
    score?: number | null;
    studios: string[];
    totalEpisodes?: number | null;
}
export interface WeeklyScheduleResponse {
    start: number;
    end: number;
    timezone: string;
    items: AiringScheduleItem[];
    total: number;
}
export interface ExternalFavouritesResponse {
    anilistFavourites: number | null;
    malFavourites: number | null;
}
export interface AnimeLikeState {
    animeId: number;
    likeCount: number;
    userLiked: boolean;
    available?: boolean;
    errorCode?: string;
    unavailableReason?: string;
}
export type ReviewSourcePlatform = 'anilist' | 'myanimelist';
export interface ExternalReviewItem {
    id: string;
    externalReviewId: number | string;
    source: ReviewSourcePlatform;
    author: string;
    authorAvatar?: string | null;
    summary?: string | null;
    body: string;
    score: number | null;
    rating?: number;
    ratingAmount?: number;
    createdAt: string | null;
    reviewUrl: string | null;
}
export interface AnimeReviewsResponse {
    animeId: number;
    malId: number | null;
    reviews: ExternalReviewItem[];
    totalCount: number;
    sources: {
        anilist: {
            available: boolean;
            count: number;
            error?: string;
        };
        myanimelist: {
            available: boolean;
            count: number;
            limitation?: string;
        };
    };
}
export interface AnimeCommunityResponse {
    animeId: number;
    malId: number | null;
    favourites: ExternalFavouritesResponse;
    likes: AnimeLikeState;
    reviews: AnimeReviewsResponse;
}
