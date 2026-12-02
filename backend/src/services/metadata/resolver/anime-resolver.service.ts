import { ResolvedAnime, ArtworkResolution, AnimeTrailer } from '@7anime/shared';
import { AniListProvider, AniListMedia } from '../providers/anilist.provider.js';
import { MalProvider, MalAnimeDetails } from '../providers/mal.provider.js';
import { TmdbProvider } from '../providers/tmdb.provider.js';
import { ExternalIdResolverService, ResolvedExternalIds } from './external-id-resolver.service.js';
import { LogoResolverService } from './logo-resolver.service.js';
import { ArtworkResolverService } from './artwork-resolver.service.js';
import { redisCache, SEVEN_DAYS_SECONDS } from '../../cache/redis-cache.service.js';

export class AnimeResolverService {
  /**
   * Generates a URL-safe route slug from title and ID.
   * e.g. "One Piece", 21 -> "one-piece-21"
   */
  public static generateRouteId(title: string, id: number): string {
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return `${slug || 'anime'}-${id}`;
  }

  /**
   * Sanitizes description string by decoding HTML entities first, removing unsafe
   * markup containers and attributes, and normalizing safe formatting (`br`, `i`/`em`, `b`/`strong`, `u`).
   */
  public static cleanDescription(desc?: string): string | undefined {
    if (!desc) return undefined;
    let clean = String(desc);

    // Decode common entities up to 2 passes so double-escaped HTML is caught before stripping
    for (let i = 0; i < 2; i++) {
      const next = clean
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#0*39;|&apos;/gi, "'")
        .replace(/&nbsp;/gi, ' ')
        .replace(/&mdash;/gi, '\u2014')
        .replace(/&ndash;/gi, '\u2013')
        .replace(/&hellip;/gi, '\u2026')
        .replace(/&ldquo;/gi, '\u201c')
        .replace(/&rdquo;/gi, '\u201d')
        .replace(/&lsquo;/gi, '\u2018')
        .replace(/&rsquo;/gi, '\u2019');
      if (next === clean) break;
      clean = next;
    }

    // Strip HTML comments and executable/non-content subtrees
    clean = clean
      .replace(/<!--[\s\S]*?(-->|$)/g, '')
      .replace(/<(script|style|iframe|object|embed|svg|math|noscript|template)(?:\s[^>]*?)?>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(script|style|iframe|object|embed|svg|math|noscript|template)(?:\s[^>]*?)?(?:\/?)>[\s\S]*$/gi, '');

    // Normalize line breaks & paragraph tags, preserve only bare safe inline tags without attributes
    clean = clean
      .replace(/\r\n?/g, '\n')
      .replace(/<br\s*\/?>/gi, '<br>')
      .replace(/<\/?(p|div|section|article|blockquote|li|h[1-6])(?:\s[^>]*)?>/gi, '\n\n')
      .replace(/<(\/?)(i|em|b|strong|u)(?:\s[^>]*)?>/gi, (_, slash: string, tag: string) => {
        const t = tag.toLowerCase();
        const canonical = t === 'i' ? 'em' : t === 'b' ? 'strong' : t;
        return `<${slash ? '/' : ''}${canonical}>`;
      })
      // Strip all remaining unsafe/unsupported HTML tags while keeping comparisons like "3 < 5"
      .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?\s*\/?>/g, '')
      .replace(/(?:<br>\s*){2,}/gi, '\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return clean || undefined;
  }

  /**
   * Resolves a complete ResolvedAnime record by AniList ID with multi-provider failover.
   * Priority:
   * 1. Shared 7-Day Redis Cache
   * 2. AniList GraphQL (Primary)
   * 3. MyAnimeList (Secondary Failover if AniList is unavailable)
   * 4. Previously verified cached data
   */
  public static async resolveById(anilistId: number): Promise<ResolvedAnime | null> {
    const cacheKey = `resolved:anime:v11:${anilistId}`;

    // 1. Check Shared Global 7-Day Redis Cache
    const cached = await redisCache.get<ResolvedAnime>(cacheKey);
    if (cached) {
      return cached;
    }

    // 2. Try Primary Provider: AniList GraphQL
    try {
      const anilistMedia = await AniListProvider.getAnimeById(anilistId);
      if (anilistMedia) {
        const resolved = await this.resolveMedia(anilistMedia);
        if (resolved) {
          await redisCache.set(cacheKey, resolved, SEVEN_DAYS_SECONDS); // 7-day TTL
          return resolved;
        }
      }
    } catch (err: any) {
      console.warn(`[AnimeResolverService] AniList provider failed for ${anilistId}: ${err.message}`);
    }

    // 3. Failover to Secondary Provider: MyAnimeList
    try {
      const extIds = await ExternalIdResolverService.resolve(anilistId);
      const malId = extIds?.malId;
      if (malId) {
        const malData: MalAnimeDetails | null = await MalProvider.getAnimeById(malId);
        if (malData) {
          const resolvedFromMal = await this.resolveFromMal(anilistId, malData, extIds);
          await redisCache.set(cacheKey, resolvedFromMal, SEVEN_DAYS_SECONDS);
          return resolvedFromMal;
        }
      }
    } catch (malErr: any) {
      console.warn(`[AnimeResolverService] MAL failover failed for ${anilistId}: ${malErr.message}`);
    }

    return null;
  }

  /**
   * Resolves AniList media object + TMDB enrichment into a fully typed ResolvedAnime entity.
   */
  public static async resolveMedia(media: AniListMedia): Promise<ResolvedAnime> {
    const primaryTitle = media.title.english || media.title.romaji || 'Anime';
    const routeId = this.generateRouteId(primaryTitle, media.id);

    // 1. Resolve External IDs (AniList, MAL, TMDB, IMDb, OMDb)
    const extIds = await ExternalIdResolverService.resolveFromMedia(media);

    // 2. Resolve Artwork, TMDB Rating, and MAL Rating in parallel
    const [artSettled, tmdbRatingSettled, malRatingSettled] = await Promise.allSettled([
      ArtworkResolverService.resolveArtwork(media, extIds.tmdbId, extIds.mediaType),
      extIds.tmdbId && extIds.mediaType
        ? extIds.mediaType === 'movie'
          ? TmdbProvider.getMovieDetails(extIds.tmdbId)
          : TmdbProvider.getTvDetails(extIds.tmdbId)
        : Promise.resolve(null),
      extIds.malId && MalProvider.isConfigured()
        ? MalProvider.getAnimeById(extIds.malId)
        : Promise.resolve(null),
    ]);

    const artResult =
      artSettled.status === 'fulfilled'
        ? artSettled.value
        : await ArtworkResolverService.resolveArtwork(media, undefined, undefined);

    let tmdbRating: number | undefined = undefined;
    if (tmdbRatingSettled.status === 'fulfilled' && tmdbRatingSettled.value?.vote_average) {
      const avg = tmdbRatingSettled.value.vote_average;
      if (avg > 0) tmdbRating = Number(avg.toFixed(1));
    }

    let malRating: number | undefined = undefined;
    if (malRatingSettled.status === 'fulfilled' && malRatingSettled.value?.mean) {
      malRating = Number(malRatingSettled.value.mean.toFixed(1));
    }

    const metadataSources: string[] = ['anilist'];
    if (extIds.tmdbId) metadataSources.push('tmdb');
    if (extIds.imdbId) metadataSources.push('imdb');
    if (extIds.malId) metadataSources.push('mal');

    const resolved: ResolvedAnime = {
      id: String(media.id),
      routeId,
      externalIds: {
        anilistId: extIds.anilistId,
        malId: extIds.malId,
        tmdbId: extIds.tmdbId,
        mediaType: extIds.mediaType,
        imdbId: extIds.imdbId,
        omdbId: extIds.omdbId,
      },
      titles: {
        romaji: media.title.romaji,
        english: media.title.english,
        native: media.title.native,
        synonyms: media.synonyms || [],
      },
      description: this.cleanDescription(media.description),
      format: media.format || 'TV',
      status: media.status || 'UNKNOWN',
      season: media.season || undefined,
      seasonYear: media.seasonYear || undefined,
      startDate: media.startDate,
      endDate: media.endDate,
      episodes: media.episodes || undefined,
      duration: media.duration || undefined,
      genres: media.genres || [],
      studios: (media.studios?.nodes || []).map((s) => s.name),
      ratings: {
        anilist: media.averageScore ? Number((media.averageScore / 10).toFixed(1)) : undefined,
        mal: malRating,
        tmdb: tmdbRating,
        imdb: undefined,
      },
      artwork: artResult.artwork,
      trailer: artResult.trailer,
      metadataSources,
      popularity: media.popularity,
      isAdult: media.isAdult,
      nextAiringEpisode: media.nextAiringEpisode,
    };

    return resolved;
  }

  /**
   * Resolves an anime record when failing over to MyAnimeList data.
   */
  public static async resolveFromMal(
    anilistId: number,
    mal: MalAnimeDetails,
    extIds?: ResolvedExternalIds | null
  ): Promise<ResolvedAnime> {
    const primaryTitle = mal.alternativeTitles?.en || mal.title;
    const routeId = this.generateRouteId(primaryTitle, anilistId);

    const metadataSources = ['mal'];
    if (extIds?.tmdbId) metadataSources.push('tmdb');

    let logoUrl: string | undefined = undefined;
    if (extIds?.tmdbId) {
      try {
        const logo = await LogoResolverService.resolveLogo(anilistId);
        if (logo) logoUrl = logo.logoUrl;
      } catch {}
    }

    return {
      id: String(anilistId),
      routeId,
      externalIds: {
        anilistId,
        malId: mal.id,
        tmdbId: extIds?.tmdbId,
        mediaType: extIds?.mediaType,
        imdbId: extIds?.imdbId,
        omdbId: extIds?.omdbId,
      },
      titles: {
        romaji: mal.title,
        english: mal.alternativeTitles?.en,
        native: mal.alternativeTitles?.ja,
        synonyms: mal.alternativeTitles?.synonyms || [],
      },
      description: this.cleanDescription(mal.synopsis),
      format: mal.mediaType?.toUpperCase() || 'TV',
      status: mal.status ? mal.status.toUpperCase() : 'UNKNOWN',
      episodes: mal.numEpisodes,
      genres: (mal.genres || []).map((g) => g.name),
      studios: (mal.studios || []).map((s) => s.name),
      ratings: {
        mal: mal.mean ? Number(mal.mean.toFixed(1)) : undefined,
      },
      artwork: {
        poster: mal.mainPicture?.large || mal.mainPicture?.medium,
        logo: logoUrl,
      },
      metadataSources,
      popularity: mal.popularity,
    };
  }

  /**
   * Resolves artwork breakdown specifically for an anime.
   */
  public static async resolveArtwork(anilistId: number): Promise<ArtworkResolution | null> {
    const resolved = await this.resolveById(anilistId);
    if (!resolved) return null;

    const hasTmdb = resolved.metadataSources.includes('tmdb');

    return {
      logo: resolved.artwork.logo,
      logoSource: resolved.artwork.logo ? 'tmdb' : 'none',
      backdrop: resolved.artwork.backdrop,
      backdropSource: hasTmdb && resolved.artwork.backdrop?.includes('themoviedb.org') ? 'tmdb' : resolved.artwork.backdrop ? 'anilist' : 'fallback',
      poster: resolved.artwork.poster,
      posterSource: hasTmdb && resolved.artwork.poster?.includes('themoviedb.org') ? 'tmdb' : resolved.artwork.poster ? 'anilist' : 'fallback',
      banner: resolved.artwork.banner,
      bannerSource: resolved.artwork.banner ? 'anilist' : 'fallback',
    };
  }
}
