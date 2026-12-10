import { HttpClient } from '../../../utils/httpClient.js';
import { FOUR_DAYS_SECONDS, redisCache } from '../../cache/redis-cache.service.js';
import { anilistBreaker } from '../resolver/circuit-breaker.service.js';
import {
  AiringScheduleItem,
  ExternalReviewItem,
  RecentAiredEpisodeItem,
} from '@7anime/shared';

export interface AniListTitle {
  romaji?: string;
  english?: string;
  native?: string;
}

export interface AniListTag {
  id: number;
  name: string;
  rank?: number;
  isMediaSpoiler?: boolean;
}

export interface AniListStudioNode {
  id: number;
  name: string;
  isAnimationStudio: boolean;
}

export interface AniListRelationNode {
  id: number;
  type: string;
  format?: string;
  status?: string;
  title: AniListTitle;
  coverImage?: {
    large?: string;
    medium?: string;
  };
}

export interface AniListRelationEdge {
  relationType: string;
  node: AniListRelationNode;
}

export interface AniListExternalLink {
  id: number;
  site: string;
  url: string;
}

export interface AniListTrailer {
  id?: string;
  site?: string;
  thumbnail?: string;
}

export interface AniListAiringSchedule {
  airingAt: number;
  timeUntilAiring: number;
  episode: number;
}

export interface AniListStreamingEpisode {
  title?: string;
  thumbnail?: string;
  url?: string;
  site?: string;
}

export interface AniListFuzzyDate {
  year?: number;
  month?: number;
  day?: number;
}

export interface AniListMedia {
  id: number;
  idMal?: number;
  title: AniListTitle;
  synonyms: string[];
  description?: string;
  format?: string;
  status?: string;
  season?: string;
  seasonYear?: number;
  startDate?: AniListFuzzyDate;
  endDate?: AniListFuzzyDate;
  episodes?: number;
  duration?: number;
  averageScore?: number;
  meanScore?: number;
  popularity?: number;
  favourites?: number;
  isAdult?: boolean;
  genres: string[];
  tags: AniListTag[];
  studios?: {
    nodes: AniListStudioNode[];
  };
  coverImage?: {
    extraLarge?: string;
    large?: string;
    medium?: string;
    color?: string;
  };
  bannerImage?: string;
  relations?: {
    edges: AniListRelationEdge[];
  };
  externalLinks: AniListExternalLink[];
  trailer?: AniListTrailer;
  nextAiringEpisode?: AniListAiringSchedule;
  streamingEpisodes?: AniListStreamingEpisode[];
}

export interface AniListSearchResponse {
  pageInfo: {
    total: number;
    currentPage: number;
    lastPage: number;
    hasNextPage: boolean;
    perPage: number;
  };
  media: AniListMedia[];
}

const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

const MEDIA_FRAGMENT = `
  id
  idMal
  title {
    romaji
    english
    native
  }
  synonyms
  description(asHtml: false)
  format
  status
  season
  seasonYear
  startDate {
    year
    month
    day
  }
  endDate {
    year
    month
    day
  }
  episodes
  duration
  averageScore
  meanScore
  popularity
  favourites
  isAdult
  genres
  tags {
    id
    name
    rank
    isMediaSpoiler
  }
  studios(isMain: true) {
    nodes {
      id
      name
      isAnimationStudio
    }
  }
  coverImage {
    extraLarge
    large
    medium
    color
  }
  bannerImage
  relations {
    edges {
      relationType
      node {
        id
        type
        format
        status
        title {
          romaji
          english
        }
        coverImage {
          large
        }
      }
    }
  }
  externalLinks {
    id
    site
    url
  }
  trailer {
    id
    site
    thumbnail
  }
  nextAiringEpisode {
    airingAt
    timeUntilAiring
    episode
  }
  streamingEpisodes {
    title
    thumbnail
    url
    site
  }
`;

export class AniListProvider {
  /**
   * Fetches full anime details by AniList ID with shared 7-day Redis caching.
   */
  public static async getAnimeById(anilistId: number): Promise<AniListMedia | null> {
    if (!Number.isInteger(anilistId) || anilistId <= 0) {
      return null;
    }

    const cacheKey = `anilist:anime:${anilistId}`;
    const cached = await redisCache.get<AniListMedia>(cacheKey);
    if (cached) {
      return cached;
    }

    return anilistBreaker.execute(
      async () => {
        const query = `
          query GetAnimeDetails($id: Int) {
            Media(id: $id, type: ANIME) {
              ${MEDIA_FRAGMENT}
            }
          }
        `;

        const response = await HttpClient.post<{ data?: { Media?: AniListMedia }; errors?: any[] }>(
          ANILIST_GRAPHQL_URL,
          {
            query,
            variables: { id: anilistId },
          },
          { timeoutMs: 9000 }
        );

        if (response.errors && response.errors.length > 0) {
          console.warn(`[AniListProvider] GraphQL error for ID ${anilistId}:`, response.errors[0].message);
          return null;
        }

        const media = response.data?.Media || null;
        if (media) {
          // Default 4-day TTL in shared Redis cache (345,600s)
          await redisCache.set(cacheKey, media, FOUR_DAYS_SECONDS);
        }

        return media;
      },
      async (err) => {
        console.warn(`[AniListProvider] Circuit breaker failover for anime ${anilistId}:`, err?.message);
        return null;
      }
    );
  }

  /**
   * Fetches public written reviews and favourite count for an anime via official AniList GraphQL.
   */
  public static async getAnimeReviews(
    anilistId: number,
    page: number = 1,
    perPage: number = 25
  ): Promise<{
    available: boolean;
    malId: number | null;
    favourites: number | null;
    reviews: ExternalReviewItem[];
    total: number;
    error?: string;
  }> {
    if (!Number.isInteger(anilistId) || anilistId <= 0) {
      return { available: false, malId: null, favourites: null, reviews: [], total: 0, error: 'Invalid AniList ID' };
    }

    const safePage = Math.max(1, Math.min(20, Math.floor(page)));
    const safePerPage = Math.max(1, Math.min(50, Math.floor(perPage)));

    const query = `
      query GetAnimeReviews($id: Int, $page: Int, $perPage: Int) {
        Media(id: $id, type: ANIME) {
          id
          idMal
          favourites
          reviews(page: $page, perPage: $perPage, sort: [RATING_DESC]) {
            pageInfo {
              total
              perPage
              currentPage
              lastPage
              hasNextPage
            }
            nodes {
              id
              summary
              body
              score
              rating
              ratingAmount
              private
              siteUrl
              createdAt
              user {
                id
                name
                avatar {
                  medium
                }
              }
            }
          }
        }
      }
    `;

    return anilistBreaker.execute(
      async () => {
        const response = await HttpClient.post<{
          data?: {
            Media?: {
              id: number;
              idMal?: number | null;
              favourites?: number | null;
              reviews?: {
                pageInfo?: { total?: number };
                nodes?: Array<{
                  id: number;
                  summary?: string | null;
                  body?: string | null;
                  score?: number | null;
                  rating?: number | null;
                  ratingAmount?: number | null;
                  private?: boolean | null;
                  siteUrl?: string | null;
                  createdAt?: number | null;
                  user?: {
                    id?: number;
                    name?: string | null;
                    avatar?: { medium?: string | null } | null;
                  } | null;
                }>;
              };
            };
          };
          errors?: Array<{ message?: string }>;
        }>(
          ANILIST_GRAPHQL_URL,
          {
            query,
            variables: { id: anilistId, page: safePage, perPage: safePerPage },
          },
          { timeoutMs: 9000 }
        );

        if (response.errors && response.errors.length > 0) {
          return {
            available: false,
            malId: null,
            favourites: null,
            reviews: [],
            total: 0,
            error: response.errors[0]?.message || 'AniList GraphQL error',
          };
        }

        const media = response.data?.Media;
        if (!media) {
          return { available: false, malId: null, favourites: null, reviews: [], total: 0, error: 'Media not found on AniList' };
        }

        const nodes = media.reviews?.nodes || [];
        const reviews: ExternalReviewItem[] = [];
        for (const node of nodes) {
          if (node.private) continue;
          const bodyText = typeof node.body === 'string' ? node.body.trim() : '';
          if (!bodyText) continue;

          const createdIso =
            typeof node.createdAt === 'number' && Number.isFinite(node.createdAt)
              ? new Date(node.createdAt * 1000).toISOString()
              : null;

          reviews.push({
            id: `anilist-${node.id}`,
            externalReviewId: node.id,
            source: 'anilist',
            author: node.user?.name?.trim() || 'AniList Member',
            authorAvatar: node.user?.avatar?.medium ?? null,
            summary: node.summary?.trim() || null,
            body: bodyText,
            score: typeof node.score === 'number' && Number.isFinite(node.score) ? node.score : null,
            rating: typeof node.rating === 'number' ? node.rating : undefined,
            ratingAmount: typeof node.ratingAmount === 'number' ? node.ratingAmount : undefined,
            createdAt: createdIso,
            reviewUrl: node.siteUrl?.trim() || `https://anilist.co/review/${node.id}`,
          });
        }

        return {
          available: true,
          malId: typeof media.idMal === 'number' ? media.idMal : null,
          favourites: typeof media.favourites === 'number' ? media.favourites : null,
          reviews,
          total: typeof media.reviews?.pageInfo?.total === 'number' ? media.reviews.pageInfo.total : reviews.length,
        };
      },
      async (err) => {
        console.warn(`[AniListProvider] Failed fetching reviews for anime ${anilistId}:`, err?.message);
        return {
          available: false,
          malId: null,
          favourites: null,
          reviews: [],
          total: 0,
          error: err?.message || 'AniList temporarily unavailable',
        };
      }
    );
  }

  /**
   * Batch-fetches AniList media records via a single Page { media(id_in: ...) } GraphQL call,
   * reusing cached entries and warming individual Redis keys for missed IDs.
   */
  public static async getMediaByIds(anilistIds: number[]): Promise<Record<number, AniListMedia>> {
    const unique = Array.from(new Set(anilistIds.filter((id) => Number.isInteger(id) && id > 0)));
    const result: Record<number, AniListMedia> = {};
    if (unique.length === 0) return result;

    const missing: number[] = [];
    await Promise.all(
      unique.map(async (id) => {
        const cached = await redisCache.get<AniListMedia>(`anilist:anime:${id}`);
        if (cached) {
          result[id] = cached;
        } else {
          missing.push(id);
        }
      })
    );

    if (missing.length === 0) return result;

    const fetchedMap = await anilistBreaker.execute<Record<number, AniListMedia>>(
      async () => {
        const query = `
          query GetAnimeBatch($ids: [Int], $perPage: Int) {
            Page(page: 1, perPage: $perPage) {
              media(id_in: $ids, type: ANIME) {
                ${MEDIA_FRAGMENT}
              }
            }
          }
        `;

        const response = await HttpClient.post<{ data?: { Page?: { media?: AniListMedia[] } }; errors?: any[] }>(
          ANILIST_GRAPHQL_URL,
          {
            query,
            variables: { ids: missing.slice(0, 50), perPage: Math.min(missing.length, 50) },
          },
          { timeoutMs: 9000 }
        );

        const list = response.data?.Page?.media || [];
        const batch: Record<number, AniListMedia> = {};
        for (const m of list) {
          batch[m.id] = m;
          void redisCache.set(`anilist:anime:${m.id}`, m, FOUR_DAYS_SECONDS);
        }
        return batch;
      },
      async () => ({})
    );

    return { ...result, ...fetchedMap };
  }

  /**
   * Searches anime by text query with pagination and shared Redis caching.
   */
  public static async searchAnime(
    searchQuery: string,
    page: number = 1,
    perPage: number = 20
  ): Promise<AniListSearchResponse> {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      return {
        pageInfo: { total: 0, currentPage: page, lastPage: 1, hasNextPage: false, perPage },
        media: [],
      };
    }

    const cacheKey = `anilist:search:${trimmed.toLowerCase()}:${page}:${perPage}`;
    const cached = await redisCache.get<AniListSearchResponse>(cacheKey);
    if (cached) {
      return cached;
    }

    return anilistBreaker.execute(
      async () => {
        const query = `
          query SearchAnime($search: String, $page: Int, $perPage: Int) {
            Page(page: $page, perPage: $perPage) {
              pageInfo {
                total
                currentPage
                lastPage
                hasNextPage
                perPage
              }
              media(search: $search, type: ANIME, sort: [POPULARITY_DESC, SCORE_DESC]) {
                ${MEDIA_FRAGMENT}
              }
            }
          }
        `;

        const response = await HttpClient.post<{
          data?: {
            Page?: {
              pageInfo: AniListSearchResponse['pageInfo'];
              media: AniListMedia[];
            };
          };
          errors?: any[];
        }>(
          ANILIST_GRAPHQL_URL,
          {
            query,
            variables: { search: trimmed, page, perPage },
          },
          { timeoutMs: 9000 }
        );

        if (response.errors && response.errors.length > 0) {
          console.warn(`[AniListProvider] GraphQL search error:`, response.errors[0].message);
          return {
            pageInfo: { total: 0, currentPage: page, lastPage: 1, hasNextPage: false, perPage },
            media: [],
          };
        }

        const result: AniListSearchResponse = {
          pageInfo: response.data?.Page?.pageInfo || {
            total: 0,
            currentPage: page,
            lastPage: 1,
            hasNextPage: false,
            perPage,
          },
          media: response.data?.Page?.media || [],
        };

        await redisCache.set(cacheKey, result, FOUR_DAYS_SECONDS); // 4-day search cache
        return result;
      },
      async () => ({
        pageInfo: { total: 0, currentPage: page, lastPage: 1, hasNextPage: false, perPage },
        media: [],
      })
    );
  }

  /**
   * Fetches trending anime.
   */
  public static async getTrendingAnime(page: number = 1, perPage: number = 10): Promise<AniListMedia[]> {
    const cacheKey = `anilist:trending:${page}:${perPage}`;
    const cached = await redisCache.get<AniListMedia[]>(cacheKey);
    if (cached) {
      return cached;
    }

    return anilistBreaker.execute(
      async () => {
        const query = `
          query GetTrending($page: Int, $perPage: Int) {
            Page(page: $page, perPage: $perPage) {
              media(type: ANIME, sort: [TRENDING_DESC, POPULARITY_DESC]) {
                ${MEDIA_FRAGMENT}
              }
            }
          }
        `;

        const response = await HttpClient.post<{ data?: { Page?: { media: AniListMedia[] } } }>(
          ANILIST_GRAPHQL_URL,
          {
            query,
            variables: { page, perPage },
          },
          { timeoutMs: 9000 }
        );

        const media = response.data?.Page?.media || [];
        await redisCache.set(cacheKey, media, FOUR_DAYS_SECONDS); // 4-day trending cache
        return media;
      },
      async () => []
    );
  }

  /**
   * Fetches real recently aired episodes directly from AniList airing schedules.
   * Completely replaces synthesized timeAgo and dummy cards.
   */
  public static async getRecentAiringEpisodes(
    page: number = 1,
    perPage: number = 12
  ): Promise<RecentAiredEpisodeItem[]> {
    const cacheKey = `anilist:recent_airing:${page}:${perPage}`;
    const cached = await redisCache.get<RecentAiredEpisodeItem[]>(cacheKey);
    if (cached) {
      return cached;
    }

    return anilistBreaker.execute(
      async () => {
        const now = Math.floor(Date.now() / 1000);
        const query = `
          query GetRecentAiring($now: Int, $page: Int, $perPage: Int) {
            Page(page: $page, perPage: $perPage) {
              airingSchedules(airingAt_lesser: $now, sort: TIME_DESC) {
                id
                airingAt
                episode
                media {
                  id
                  title {
                    english
                    romaji
                    native
                  }
                  coverImage {
                    large
                    extraLarge
                  }
                  bannerImage
                  format
                  duration
                }
              }
            }
          }
        `;

        const response = await HttpClient.post<any>(
          ANILIST_GRAPHQL_URL,
          {
            query,
            variables: { now, page, perPage },
          },
          { timeoutMs: 9000 }
        );

        const rawList = response.data?.Page?.airingSchedules || [];
        const result: RecentAiredEpisodeItem[] = rawList.map((item: any) => {
          const media = item.media;
          const title = media?.title?.english || media?.title?.romaji || 'Anime';
          const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
          const routeId = `${slug}-${media?.id}`;

          // Calculate timeAgo in minutes/hours
          const diffSeconds = Math.max(0, now - item.airingAt);
          const minutes = Math.floor(diffSeconds / 60);
          const hours = Math.floor(minutes / 60);
          const days = Math.floor(hours / 24);

          let timeAgoText = `${minutes}m ago`;
          if (days > 0) {
            timeAgoText = `${days}d ago`;
          } else if (hours > 0) {
            timeAgoText = `${hours}h ago`;
          }

          return {
            id: item.id,
            anilistId: media?.id,
            routeId,
            title,
            episode: item.episode,
            airingAt: item.airingAt,
            timeAgoText,
            thumbnail: media?.bannerImage || media?.coverImage?.extraLarge || media?.coverImage?.large,
            poster: media?.coverImage?.large,
            duration: media?.duration ? `${media.duration}m` : '24m',
            hasSub: true,
            hasDub: false,
          };
        });

        // 10-minute cache for live recent airing rail (refreshes frequently)
        await redisCache.set(cacheKey, result, 600);
        return result;
      },
      async () => []
    );
  }

  /**
   * Fetches airing schedule between UTC start and end timestamps.
   * Returns normalized AiringScheduleItem records with status and IST-ready release metadata.
   */
  public static async getWeeklyAiringSchedule(
    start: number,
    end: number,
    page: number = 1,
    perPage: number = 50
  ): Promise<{ items: AiringScheduleItem[]; total: number }> {
    const cacheKey = `anilist:schedule:${start}:${end}:${page}:${perPage}`;
    const cached = await redisCache.get<{ items: AiringScheduleItem[]; total: number }>(cacheKey);
    if (cached) {
      return cached;
    }

    return anilistBreaker.execute(
      async () => {
        const now = Math.floor(Date.now() / 1000);
        const query = `
          query GetWeeklyAiringSchedule($start: Int, $end: Int, $page: Int, $perPage: Int) {
            Page(page: $page, perPage: $perPage) {
              pageInfo {
                total
                hasNextPage
              }
              airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: [TIME]) {
                id
                airingAt
                timeUntilAiring
                episode
                media {
                  id
                  idMal
                  title {
                    english
                    romaji
                    native
                  }
                  coverImage {
                    large
                    extraLarge
                  }
                  bannerImage
                  format
                  status
                  episodes
                  duration
                  genres
                  averageScore
                  studios(isMain: true) {
                    nodes {
                      id
                      name
                    }
                  }
                }
              }
            }
          }
        `;

        const response = await HttpClient.post<any>(
          ANILIST_GRAPHQL_URL,
          {
            query,
            variables: { start, end, page, perPage },
          },
          { timeoutMs: 9000 }
        );

        const rawList = response.data?.Page?.airingSchedules || [];
        const total = response.data?.Page?.pageInfo?.total || rawList.length;

        const items: AiringScheduleItem[] = rawList.map((item: any) => {
          const media = item.media;
          const eng = media?.title?.english?.trim();
          const rom = media?.title?.romaji?.trim();
          const nat = media?.title?.native?.trim();
          const title = eng || rom || 'Anime';
          const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
          const routeId = `${slug}-${media?.id}`;

          let status: 'released' | 'upcoming' | 'delayed' = 'upcoming';
          if (item.airingAt <= now) {
            status = 'released';
          } else if (media?.status === 'CANCELLED' || media?.status === 'HIATUS') {
            status = 'delayed';
          }

          const studios = (media?.studios?.nodes || []).map((s: any) => s.name).filter(Boolean);

          return {
            id: item.id,
            anilistId: media?.id,
            malId: media?.idMal || null,
            routeId,
            title,
            romajiTitle: rom || undefined,
            nativeTitle: nat || undefined,
            episode: item.episode,
            airingAt: item.airingAt,
            timeUntilAiring: item.airingAt - now,
            status,
            poster: media?.coverImage?.extraLarge || media?.coverImage?.large || '',
            banner: media?.bannerImage || null,
            format: media?.format || 'TV',
            genres: media?.genres || [],
            score: media?.averageScore ? Number((media.averageScore / 10).toFixed(1)) : null,
            studios,
            totalEpisodes: media?.episodes || null,
          };
        });

        const result = { items, total };
        // 10-minute cache for weekly schedule
        await redisCache.set(cacheKey, result, 600);
        return result;
      },
      async () => ({ items: [], total: 0 })
    );
  }

  /**
   * Fetches unified homepage sections feed matching frontend HOMEPAGE_SECTIONS_QUERY
   * and caches in shared Redis for 4 days (345,600s) across all visitors.
   */
  public static async getHomepageFeed(
    season: 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL',
    seasonYear: number
  ): Promise<{
    spotlight: AniListMedia[];
    trending: AniListMedia[];
    popular: AniListMedia[];
    airing: AniListMedia[];
    topRated: AniListMedia[];
    seasonal: AniListMedia[];
    movies: AniListMedia[];
    upcoming: AniListMedia[];
  }> {
    const cacheKey = `7anime:v1:homepage:feed:${season}:${seasonYear}`;
    return redisCache.getOrSet(
      cacheKey,
      async () => {
        return anilistBreaker.execute(
          async () => {
            const railFragment = `
              id
              idMal
              title {
                romaji
                english
                native
              }
              synonyms
              format
              status
              season
              seasonYear
              startDate {
                year
                month
                day
              }
              episodes
              duration
              averageScore
              popularity
              isAdult
              genres
              studios(isMain: true) {
                nodes {
                  id
                  name
                  isAnimationStudio
                }
              }
              coverImage {
                extraLarge
                large
                medium
                color
              }
              bannerImage
              nextAiringEpisode {
                airingAt
                timeUntilAiring
                episode
              }
            `;

            const query = `
              query HomepageSectionsFeed($season: MediaSeason, $seasonYear: Int) {
                spotlight: Page(page: 1, perPage: 10) {
                  media(type: ANIME, sort: [TRENDING_DESC, POPULARITY_DESC], isAdult: false) {
                    ${railFragment}
                    description(asHtml: false)
                  }
                }
                trending: Page(page: 1, perPage: 18) {
                  media(type: ANIME, sort: [TRENDING_DESC], isAdult: false) {
                    ${railFragment}
                  }
                }
                popular: Page(page: 1, perPage: 18) {
                  media(type: ANIME, sort: [POPULARITY_DESC], isAdult: false) {
                    ${railFragment}
                  }
                }
                airing: Page(page: 1, perPage: 18) {
                  media(type: ANIME, status: RELEASING, sort: [POPULARITY_DESC], isAdult: false) {
                    ${railFragment}
                  }
                }
                topRated: Page(page: 1, perPage: 18) {
                  media(type: ANIME, sort: [SCORE_DESC], isAdult: false) {
                    ${railFragment}
                  }
                }
                seasonal: Page(page: 1, perPage: 18) {
                  media(type: ANIME, season: $season, seasonYear: $seasonYear, sort: [POPULARITY_DESC], isAdult: false) {
                    ${railFragment}
                  }
                }
                movies: Page(page: 1, perPage: 18) {
                  media(type: ANIME, format: MOVIE, sort: [POPULARITY_DESC], isAdult: false) {
                    ${railFragment}
                  }
                }
                upcoming: Page(page: 1, perPage: 18) {
                  media(type: ANIME, status: NOT_YET_RELEASED, sort: [POPULARITY_DESC], isAdult: false) {
                    ${railFragment}
                    description(asHtml: false)
                  }
                }
              }
            `;

            const response = await HttpClient.post<{
              data?: {
                spotlight?: { media?: AniListMedia[] };
                trending?: { media?: AniListMedia[] };
                popular?: { media?: AniListMedia[] };
                airing?: { media?: AniListMedia[] };
                topRated?: { media?: AniListMedia[] };
                seasonal?: { media?: AniListMedia[] };
                movies?: { media?: AniListMedia[] };
                upcoming?: { media?: AniListMedia[] };
              };
            }>(
              ANILIST_GRAPHQL_URL,
              {
                query,
                variables: { season, seasonYear },
              },
              { timeoutMs: 10000 }
            );

            return {
              spotlight: response.data?.spotlight?.media || [],
              trending: response.data?.trending?.media || [],
              popular: response.data?.popular?.media || [],
              airing: response.data?.airing?.media || [],
              topRated: response.data?.topRated?.media || [],
              seasonal: response.data?.seasonal?.media || [],
              movies: response.data?.movies?.media || [],
              upcoming: response.data?.upcoming?.media || [],
            };
          },
          async () => ({
            spotlight: [],
            trending: [],
            popular: [],
            airing: [],
            topRated: [],
            seasonal: [],
            movies: [],
            upcoming: [],
          })
        );
      },
      FOUR_DAYS_SECONDS
    );
  }
}
