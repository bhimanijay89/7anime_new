import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ResilientImage } from '@/src/components/ResilientImage';
import {
  buildPosterFallbackChain,
  getOptimizedThumbProps,
  handleOptimizedImageError,
} from '@/src/utils/optimizeImage';
import {
  ArrowDownUp,
  ArrowLeft,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  Clock,
  Download,
  Eye,
  EyeOff,
  Film,
  Grid,
  Heart,
  List,
  MessageSquare,
  Play,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type { ResolvedAnime, AnimeEpisodeCatalogue } from '@7anime/shared';
import { useAiringCountdown } from '@/src/utils/useAiringCountdown';
import { RichText } from '@/src/components/RichText';
import { toPlainText } from '@/src/utils/contentSanitizer';
import { useApp } from '@/src/context/AppContext';
import {
  getDisplayTitle,
} from '@/src/data/catalogService';
import { filterEpisodeList } from '@/src/utils/catalogFilter';
import { AnimeCard } from '@/src/components/AnimeCard';
import { LibraryStatusTrigger } from '@/src/components/LibraryStatusTrigger';
import { ExternalReviewsSectionContent } from '@/src/components/ExternalReviewsSectionContent';
import { triggerLiquidShockwave } from '@/src/components/liquid-glass/ShockwaveEffect';
import {
  CrystalGlassButton,
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from '@/src/components/liquid-glass';
import { CinematicTrailerBackground } from '@/src/components/CinematicTrailerBackground';
import { useAnimeCommunity } from '@/src/hooks/useAnimeCommunity';
import { apiClient } from '@/src/services/apiClient';
import { ArtworkResolver, ComprehensiveArtwork } from '@/src/services/artworkResolver';
import { AniListService } from '@/src/services/anilist';
import { EpisodeThumbnail } from '@/src/components/EpisodeThumbnail';
import { DetailPageSkeleton, ErrorState } from '@/src/components/Skeletons';
import type { AnimeTitle, EpisodeItem, EpisodeKind } from '@/src/types/anime';

type DetailTab = 'episodes' | 'related' | 'similar' | 'comments' | 'downloads';

/**
 * Extracts a numeric AniList ID from various slug patterns:
 * e.g. "21" -> 21, "one-piece-21" -> 21, "blue-box-season-2-189123" -> 189123
 * Strictly rejects season/part numbers like "blue-box-season-2" -> null (triggers search fallback).
 */
function extractAniListId(rawParam?: string): number | null {
  if (!rawParam) return null;
  let decoded = rawParam;
  try {
    decoded = decodeURIComponent(rawParam);
  } catch {}
  const clean = decoded.trim().replace(/[?#].*$/, '').replace(/\/+$/, '').trim();
  if (/^\d+$/.test(clean)) {
    return parseInt(clean, 10);
  }
  // Exclude season, part, cour, or stage numbers (e.g. -season-2, -part-2)
  if (/-(season|part|cour|stage)-\d+$/i.test(clean)) {
    return null;
  }
  const match = clean.match(/-(\d+)$/);
  if (match) {
    return parseInt(match[1], 10);
  }
  return null;
}

export const AnimeDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t, user, contentPrefs, playerPrefs, setPlayerPrefs, queueAuthAction, showToast } = useApp();

  // Live resolved metadata state
  const [anime, setAnime] = useState<AnimeTitle | null>(null);
  const [resolvedAnime, setResolvedAnime] = useState<ResolvedAnime | null>(null);
  const [artwork, setArtwork] = useState<ComprehensiveArtwork | null>(null);
  const [episodesData, setEpisodesData] = useState<AnimeEpisodeCatalogue | null>(null);
  const airingCountdown = useAiringCountdown(resolvedAnime?.nextAiringEpisode ?? null);
  const [liveRelations, setLiveRelations] = useState<AnimeTitle[]>([]);
  const [liveRecommendations, setLiveRecommendations] = useState<AnimeTitle[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logoError, setLogoError] = useState(false);
  const requestIdRef = useRef(0);

  async function loadDetailData(force = false) {
    const currentRequestId = ++requestIdRef.current;
    setIsLoading(true);
    setError(null);
    setLogoError(false);
    // Explicitly reset prior anime state to prevent cross-anime leakage during navigation
    setAnime(null);
    setResolvedAnime(null);
    setArtwork(null);
    setEpisodesData(null);
    setLiveRelations([]);
    setLiveRecommendations([]);

    // 1. Extract or search AniList ID
    let targetId = extractAniListId(id);
    if (!targetId && id) {
      try {
        let cleanQuery = decodeURIComponent(id)
          .replace(/[?#].*$/, '')
          .replace(/\/+$/, '')
          .replace(/-(season|part|cour|stage)-\d+$/i, '')
          .replace(/-\d+$/, '')
          .replace(/-/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const matches = await AniListService.searchPreview(cleanQuery, 1);
        if (matches.length > 0) {
          targetId = matches[0].id;
        }
      } catch (e) {
        console.warn('[AnimeDetailPage] AniList search fallback failed:', e);
      }
    }

    if (!targetId) {
      setIsLoading(false);
      setError(`Anime "${id}" could not be identified.`);
      return;
    }

    try {
      const [backendResolved, anilistDetails, episodesResult, logoResult] = await Promise.allSettled([
        apiClient.getAnimeById(targetId, force),
        AniListService.getAnimeDetails(targetId, force),
        apiClient.getEpisodes(targetId, force),
        apiClient.getLogo(targetId, force),
      ]);

      if (currentRequestId !== requestIdRef.current) return;

      const backendData = backendResolved.status === 'fulfilled' ? backendResolved.value : null;
      const anilistData = anilistDetails.status === 'fulfilled' ? anilistDetails.value : null;
      const catData = episodesResult.status === 'fulfilled' ? episodesResult.value : null;
      const logoData = logoResult.status === 'fulfilled' ? logoResult.value : null;
      const directLogo = (logoData && logoData.verificationStatus !== 'rejected') ? logoData.logoUrl : undefined;
      if (catData) {
        setEpisodesData(catData);
      }

      if (!backendData && !anilistData) {
        // Automatic single retry with 600ms delay in case of transient network startup delay
        if (!force) {
          await new Promise((r) => setTimeout(r, 600));
          if (currentRequestId === requestIdRef.current) {
            return loadDetailData(true);
          }
        }
        throw new Error(`Failed to load anime with ID ${targetId}`);
      }

      if (anilistData) {
        setLiveRelations(anilistData.related);
        setLiveRecommendations(anilistData.recommendations);
      }

      const verifiedEpCount = catData?.totalAnnouncedEpisodes ?? catData?.airedEpisodeCount ?? backendData?.episodes ?? anilistData?.anime?.episodeCount ?? 0;
      const verifiedSubCount = catData?.airedEpisodeCount ?? verifiedEpCount;

      let base: AnimeTitle;
      if (anilistData) {
        base = {
          ...anilistData.anime,
          episodeCount: verifiedEpCount || anilistData.anime.episodeCount,
          subCount: verifiedSubCount || anilistData.anime.subCount,
        };
      } else {
        base = {
          id: targetId,
          slug: backendData!.routeId || String(targetId),
          routeId: backendData!.routeId || String(targetId),
          title: backendData!.titles.english || backendData!.titles.romaji || 'Untitled',
          poster: backendData!.artwork.poster || '',
          banner: backendData!.artwork.backdrop || null,
          year: backendData!.seasonYear ?? null,
          score: backendData!.ratings.tmdb ?? backendData!.ratings.anilist ?? null,
          rating: 'PG-13',
          duration: backendData!.duration ? `${backendData!.duration} min` : '24 min',
          status: backendData!.status || 'RELEASING',
          type: backendData!.format || 'TV',
          genres: backendData!.genres || [],
          studios: backendData!.studios || [],
          episodeCount: verifiedEpCount,
          subCount: verifiedSubCount,
          dubCount: 0,
          synopsis: backendData!.description || '',
          malId: backendData!.externalIds?.malId ?? null,
          anilistId: targetId,
        };
      }

      if (backendData) {
        setResolvedAnime(backendData);
        const resolvedArt = ArtworkResolver.resolve(backendData);
        setArtwork(resolvedArt);
        if (resolvedArt.poster) base.poster = resolvedArt.poster;
        if (resolvedArt.backdrop) base.banner = resolvedArt.backdrop;
        const chosenLogo = directLogo || (resolvedArt.logo && resolvedArt.logoSource === 'tmdb' ? resolvedArt.logo : undefined);
        if (chosenLogo) base.logo = chosenLogo;
        if (resolvedArt.trailer) base.trailer = resolvedArt.trailer;
      } else if (directLogo) {
        base.logo = directLogo;
      }

      setAnime(base);
    } catch (err: unknown) {
      console.error('[AnimeDetailPage] Failed to load anime:', err);
      const errMsg = err instanceof Error ? err.message : 'Failed to load anime details';
      setError(errMsg);
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    loadDetailData();
  }, [id]);

  const allEpisodes: EpisodeItem[] = useMemo(() => {
    // 1. If backend resolved catalogue has episodes, map them
    if (episodesData?.episodes && episodesData.episodes.length > 0) {
      return episodesData.episodes.map((ep) => {
        let kind: EpisodeKind = 'unknown';
        if (ep.classification) {
          kind = ep.classification.toLowerCase() as EpisodeKind;
        } else if (ep.isFiller === true) {
          kind = 'filler';
        }
        return {
          number: ep.number,
          title: ep.title || `Episode ${ep.number}`,
          synopsis: ep.overview || `Episode ${ep.number} of ${anime?.title || 'the series'}.`,
          aired: ep.airDate || `${anime?.year || ''}`,
          duration: ep.duration ? `${ep.duration}m` : (anime?.duration != null ? `${anime.duration}m` : '24m'),
          durationSec: ep.duration ? ep.duration * 60 : 1440,
          hasSub: Boolean(ep.hasSub),
          hasDub: Boolean(ep.hasDub),
          kind,
          classificationSource: ep.classificationSource,
          arc: 'Season 1',
          season: ep.seasonNumber ?? ep.tmdbSeasonNumber ?? 1,
          thumbnail: ep.thumbnail || anime?.banner || anime?.poster || anime?.cover || null,
          source: ep.source,
          metadataVerified: ep.metadataVerified,
          isPlayable: ep.isPlayable,
        };
      });
    }

    // 2. Client-side Guaranteed Fallback:
    // If backend catalogue returned 0 records or is resolving/stale, but the anime has confirmed released episodes:
    let confirmedCount = 0;
    if (typeof episodesData?.airedEpisodeCount === 'number' && episodesData.airedEpisodeCount > 0) {
      confirmedCount = episodesData.airedEpisodeCount;
    } else if (anime?.status === 'FINISHED' || !anime?.status) {
      confirmedCount = episodesData?.totalAnnouncedEpisodes || anime?.episodeCount || 0;
    } else if (anime?.subCount && anime.subCount > 0) {
      confirmedCount = anime.subCount;
    } else if (anime?.status !== 'NOT_YET_RELEASED' && anime?.episodeCount && anime.episodeCount > 0) {
      confirmedCount = anime.episodeCount;
    }

    if (confirmedCount > 0) {
      const cleanDur = anime?.duration ? `${String(anime.duration).replace(/\s*min\b/gi, '').trim()}m` : '24m';
      return Array.from({ length: confirmedCount }, (_, i) => {
        const num = i + 1;
        return {
          number: num,
          title: `Episode ${num}`,
          synopsis: `Episode ${num} of ${anime?.title || 'the series'}.`,
          aired: anime?.year ? `${anime.year}` : '',
          duration: cleanDur,
          durationSec: 1440,
          hasSub: false,
          hasDub: false,
          kind: 'unknown' as EpisodeKind,
          classificationSource: 'generated_fallback',
          arc: 'Season 1',
          season: 1,
          thumbnail: anime?.banner || anime?.poster || anime?.cover || null,
          source: 'GENERATED_FALLBACK',
          metadataVerified: false,
          isPlayable: false,
        };
      });
    }

    return [];
  }, [episodesData, anime]);

  const [activeTab, setActiveTab] = useState<DetailTab>('episodes');
  const [expandedSyn, setExpandedSyn] = useState(false);
  const [notifyOn, setNotifyOn] = useState(() => apiClient.isAnimeAlertSubscribed(anime?.id));
  useEffect(() => {
    const targetId = Number(anime?.anilistId ?? anime?.id);
    setNotifyOn(apiClient.isAnimeAlertSubscribed(targetId));
    const onAlertSynced = (evt: Event) => {
      const detail = (evt as CustomEvent<{ anilistId?: number; enabled?: boolean } | undefined>).detail;
      if (detail && detail.anilistId === targetId) {
        setNotifyOn(Boolean(detail.enabled));
      }
    };
    window.addEventListener('7anime:alert-synced', onAlertSynced);
    return () => window.removeEventListener('7anime:alert-synced', onAlertSynced);
  }, [anime?.id, anime?.anilistId]);
  const [epSearch, setEpSearch] = useState('');
  const [debouncedEpSearch, setDebouncedEpSearch] = useState('');
  const [arcFilter, setArcFilter] = useState('all');
  const [classificationFilter, setClassificationFilter] = useState<'all' | 'canon' | 'mixed' | 'filler'>('all');
  const [sortOrder, setSortOrder] = useState<'oldest' | 'newest'>('oldest');
  const [hideFiller, setHideFiller] = useState(false);
  const [hideSpoilerThumbs, setHideSpoilerThumbs] = useState(false);
  const [episodeLayout, setEpisodeLayout] = useState<'list' | 'grid'>(() => {
    try {
      const saved = localStorage.getItem('7anime:detail-ep-layout:v1');
      return saved === 'list' || saved === 'grid' ? saved : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [selectedEpisodeNumber, setSelectedEpisodeNumber] = useState<number | null>(null);
  const [audioFilter, setAudioFilter] = useState<'all' | 'sub' | 'dub'>('all');
  const [epLimit, setEpLimit] = useState(60);
  const [epRange, setEpRange] = useState<string>('all');
  const skipFiller = Boolean(playerPrefs.skipFiller);

  useEffect(() => {
    try {
      localStorage.setItem('7anime:detail-ep-layout:v1', episodeLayout);
    } catch {}
  }, [episodeLayout]);

  useEffect(() => {
    const clean = epSearch;
    if (clean === '') {
      setDebouncedEpSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedEpSearch(clean), 150);
    return () => window.clearTimeout(timer);
  }, [epSearch]);
  const [showAllTags, setShowAllTags] = useState(false);

  const {
    community,
    loading: communityLoading,
    error: communityError,
    liking: isLiking,
    likeDiagnostic,
    toggleLike,
  } = useAnimeCommunity(
    anime?.anilistId ?? anime?.id ?? null,
    anime?.malId ?? resolvedAnime?.externalIds?.malId ?? null,
    anime?.routeId
  );

  useEffect(() => {
    setEpLimit(60);
  }, [id, arcFilter, debouncedEpSearch, classificationFilter, hideFiller, audioFilter, epRange]);

  const arcs = useMemo(() => Array.from(new Set(allEpisodes.map((e) => e.arc))), [allEpisodes]);
  const canonCount = useMemo(() => allEpisodes.filter((e) => e.kind === 'canon').length, [allEpisodes]);
  const mixedCount = useMemo(() => allEpisodes.filter((e) => e.kind === 'mixed').length, [allEpisodes]);
  const fillerCount = useMemo(() => allEpisodes.filter((e) => e.kind === 'filler').length, [allEpisodes]);
  const confirmedSubCount = useMemo(() => allEpisodes.filter((e) => e.hasSub === true).length, [allEpisodes]);
  const confirmedDubCount = useMemo(() => allEpisodes.filter((e) => e.hasDub === true).length, [allEpisodes]);

  const epChunks = useMemo(() => {
    if (allEpisodes.length <= 100) return [];
    const chunks: Array<{ label: string; start: number; end: number }> = [];
    for (let i = 0; i < allEpisodes.length; i += 100) {
      const start = i + 1;
      const end = Math.min(i + 100, allEpisodes.length);
      chunks.push({ label: `${start} - ${end}`, start, end });
    }
    return chunks;
  }, [allEpisodes.length]);

  const filteredEpisodes = useMemo(() => {
    let list = allEpisodes;
    if (epRange !== 'all' && !debouncedEpSearch.trim()) {
      const selectedChunk = epChunks.find((c) => c.label === epRange);
      if (selectedChunk) {
        list = list.filter((e) => e.number >= selectedChunk.start && e.number <= selectedChunk.end);
      }
    }
    return filterEpisodeList(list, {
      arc: arcFilter,
      query: debouncedEpSearch,
      sortOrder,
      classificationFilter,
      hideFiller,
      audioFilter,
    });
  }, [allEpisodes, epRange, epChunks, arcFilter, debouncedEpSearch, sortOrder, classificationFilter, hideFiller, audioFilter]);

  const hasActiveEpisodeFilters =
    arcFilter !== 'all' ||
    epSearch.trim() !== '' ||
    classificationFilter !== 'all' ||
    hideFiller ||
    audioFilter !== 'all' ||
    epRange !== 'all' ||
    sortOrder !== 'oldest';

  const resetEpisodeFilters = () => {
    setEpSearch('');
    setDebouncedEpSearch('');
    setArcFilter('all');
    setClassificationFilter('all');
    setSortOrder('oldest');
    setHideFiller(false);
    setAudioFilter('all');
    setEpRange('all');
  };

  const similarTitles = liveRecommendations;
  const relatedTitles = liveRelations;
  const displayTitle = anime ? getDisplayTitle(anime, contentPrefs.titleLanguage === 'original') : '';
  const isLiked = community?.likes.userLiked ?? false;
  const realLikeCount = community?.likes.likeCount ?? 0;
  const isOngoing = anime ? (anime.status.toLowerCase().includes('releas') || anime.status.toLowerCase().includes('air')) : false;
  const realPopularity = resolvedAnime?.popularity
    ? resolvedAnime.popularity.toLocaleString()
    : '—';

  const kindColor = (kind: EpisodeItem['kind']) => {
    if (kind === 'canon') return '#4ade80';
    if (kind === 'mixed') return '#facc15';
    if (kind === 'filler') return '#fb7185';
    return '#94a3b8';
  };

  // Resolve trailer key for background playback
  const trailerKey = artwork?.trailer?.key || resolvedAnime?.trailer?.key || anime?.trailer?.key || null;
  const backdropUrl = artwork?.backdrop || anime?.banner || anime?.poster || '';

  if (isLoading) {
    return <DetailPageSkeleton />;
  }

  if (error || !anime) {
    return (
      <div className="page-shell" style={{ padding: '80px 24px' }}>
        <ErrorState
          title="Anime Not Found"
          message={error || 'Could not find details for this title.'}
          onRetry={() => loadDetailData(true)}
        />
      </div>
    );
  }

  return (
    <div>
      <section className="detail-hero">
        {/* Cinematic Trailer Background with Seamless Fallback */}
        <CinematicTrailerBackground
          backdropUrl={backdropUrl}
          posterUrl={anime.poster}
          trailerKey={trailerKey}
          title={displayTitle}
        />

        <div className="app-content-frame" style={{ position: 'relative', zIndex: 2, marginBottom: 14 }}>
          <button
            type="button"
            className="detail-back-circle"
            onClick={() => navigate(-1)}
            aria-label="Go back"
          >
            <ArrowLeft size={18} />
          </button>
        </div>

        <div className="detail-layout">
          <div className="detail-aside-col">
            <div className="detail-poster">
              <ResilientImage
                candidates={buildPosterFallbackChain({
                  coverImageExtraLarge: anime.coverImageExtraLarge,
                  coverImageLarge: anime.coverImageLarge,
                  coverImage: anime.cover,
                  poster: anime.poster,
                  bannerImage: anime.banner,
                })}
                alt={displayTitle}
                width={230}
                height={345}
                decoding="async"
                referrerPolicy="no-referrer"
              />
            </div>

            <div className="detail-sidebar-meta">
              <div>
                <div className="detail-sidebar-row__label">Format</div>
                <div className="detail-sidebar-row__val">{anime.type}</div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Total Episodes</div>
                <div className="detail-sidebar-row__val">
                  {episodesData?.totalAnnouncedEpisodes
                    ? episodesData.totalAnnouncedEpisodes.toLocaleString()
                    : isOngoing
                      ? 'Ongoing (TBA)'
                      : anime.episodeCount > 0
                        ? anime.episodeCount.toLocaleString()
                        : '—'}
                </div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Aired Episodes</div>
                <div className="detail-sidebar-row__val">
                  {(episodesData?.airedEpisodeCount && episodesData.airedEpisodeCount > 0)
                    ? episodesData.airedEpisodeCount.toLocaleString()
                    : allEpisodes.length > 0
                      ? allEpisodes.length.toLocaleString()
                      : anime.status === 'FINISHED' && anime.episodeCount > 0
                        ? anime.episodeCount.toLocaleString()
                        : anime.subCount > 0
                          ? anime.subCount.toLocaleString()
                          : episodesData?.airedEpisodeCount === 0
                            ? '0 (Not Yet Aired)'
                            : '—'}
                </div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Available Records</div>
                <div className="detail-sidebar-row__val" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>{(episodesData?.verifiedRecordsCount ?? allEpisodes.filter(e => e.metadataVerified === true && e.source !== 'GENERATED_FALLBACK').length).toLocaleString()}</span>
                  {(episodesData?.completenessStatus === 'complete' || (allEpisodes.length > 0 && allEpisodes.every(e => e.metadataVerified === true && e.source !== 'GENERATED_FALLBACK'))) ? (
                    <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: 'rgba(74, 222, 128, 0.15)', color: '#4ade80', fontWeight: 600 }}>
                      Complete
                    </span>
                  ) : episodesData?.completenessStatus === 'partial' ? (
                    <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: 'rgba(250, 204, 21, 0.15)', color: '#facc15', fontWeight: 600 }}>
                      Partial
                    </span>
                  ) : (episodesData?.completenessStatus === 'fallback_generated' || (allEpisodes.length > 0 && allEpisodes.some(e => e.source === 'GENERATED_FALLBACK'))) ? (
                    <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', fontWeight: 600 }}>
                      Generated
                    </span>
                  ) : episodesData?.completenessStatus === 'resolving' ? (
                    <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: 'rgba(96, 165, 250, 0.15)', color: '#60a5fa', fontWeight: 600 }}>
                      Airing Soon
                    </span>
                  ) : episodesData?.completenessStatus === 'not_applicable' ? (
                    <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 4, background: 'rgba(192, 132, 252, 0.15)', color: '#c084fc', fontWeight: 600 }}>
                      Feature / Movie
                    </span>
                  ) : null}
                </div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Playable Episodes</div>
                <div className="detail-sidebar-row__val">
                  {allEpisodes.filter(e => e.isPlayable === true).length > 0
                    ? allEpisodes.filter(e => e.isPlayable === true).length.toLocaleString()
                    : '0 (Pending)'}
                </div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Duration</div>
                <div className="detail-sidebar-row__val">
                  {anime.duration ? `${String(anime.duration).replace(/\s*min\b/gi, '').trim()} min per episode` : '24 min per episode'}
                </div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Aired</div>
                <div className="detail-sidebar-row__val">
                  {anime.season ? `${anime.season} ` : ''}
                  {anime.year ?? '—'}
                </div>
              </div>
              {anime.score !== null && (
                <div>
                  <div className="detail-sidebar-row__label">Score</div>
                  <div className="detail-sidebar-row__val" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Star size={13} fill="#ffd35a" color="#ffd35a" />
                    <span>{anime.score.toFixed(1)}</span>
                  </div>
                </div>
              )}
              <div>
                <div className="detail-sidebar-row__label">Popularity</div>
                <div className="detail-sidebar-row__val" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Eye size={13} style={{ opacity: 0.7 }} />
                  <span>{realPopularity}</span>
                </div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Likes</div>
                <div className="detail-sidebar-row__val" data-testid="native-likes">
                  {realLikeCount.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Studios</div>
                <div className="detail-sidebar-row__val">
                  {anime.studios.length ? anime.studios.join(', ') : 'Independent'}
                </div>
              </div>
              {anime.season && (
                <div>
                  <div className="detail-sidebar-row__label">Season</div>
                  <div className="detail-sidebar-row__val">
                    {anime.season} {anime.year ?? ''}
                  </div>
                </div>
              )}
              <div>
                <div className="detail-sidebar-row__label">Status</div>
                <div className="detail-sidebar-row__val">
                  {isOngoing ? 'Airing' : 'Finished'}
                </div>
              </div>
              <div>
                <div className="detail-sidebar-row__label">Audio</div>
                <div className="detail-sidebar-row__val">
                  {anime.subCount} sub · {anime.dubCount} dub
                </div>
              </div>
              {anime.rating && (
                <div>
                  <div className="detail-sidebar-row__label">Rated</div>
                  <div className="detail-sidebar-row__val">{anime.rating}</div>
                </div>
              )}
              {anime.native && (
                <div>
                  <div className="detail-sidebar-row__label">Native title</div>
                  <div className="detail-sidebar-row__val">{anime.native}</div>
                </div>
              )}
              {anime.tags && anime.tags.length > 0 && (
                <div className="detail-sidebar-meta__tags">
                  <div className="detail-sidebar-row__label">Tags</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 4 }}>
                    {(showAllTags ? anime.tags : anime.tags.slice(0, 4)).map((tg) => (
                      <Link
                        key={tg}
                        to={`/anime?tag=${encodeURIComponent(tg)}`}
                        style={{
                          padding: '3px 8px',
                          borderRadius: 999,
                          background: 'rgba(255,255,255,0.07)',
                          border: '1px solid rgba(255,255,255,0.1)',
                          fontSize: 11.5,
                          color: 'rgba(255,255,255,0.86)',
                        }}
                      >
                        {tg}
                      </Link>
                    ))}
                    {anime.tags.length > 4 && (
                      <button
                        type="button"
                        onClick={() => setShowAllTags((s) => !s)}
                        style={{
                          padding: '3px 8px',
                          borderRadius: 999,
                          border: '1px solid rgba(255,255,255,0.12)',
                          background: 'transparent',
                          color: '#9cc3ff',
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {showAllTags ? 'Less' : `+${anime.tags.length - 4} more`}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="detail-main-col" style={{ minWidth: 0 }}>
            {anime.logo && !logoError ? (
              <img
                src={anime.logo}
                alt={displayTitle}
                className="spot-logo detail-hero-logo"
                onError={() => setLogoError(true)}
              />
            ) : (
              <h1 className="detail-hero-title">
                {displayTitle}
              </h1>
            )}

            <div className="detail-hero-chips">
              {anime.score !== null && (
                <span className="spot-meta-frost score">
                  <Star size={13} />
                  <span>{anime.score.toFixed(1)}</span>
                </span>
              )}
              {anime.year && <span className="spot-meta-frost">{anime.year}</span>}
              {anime.episodeCount > 0 && (
                <span className="spot-meta-frost">{anime.episodeCount} Episodes</span>
              )}
              {airingCountdown && (
                <span className="spot-meta-frost" style={{ color: '#9cc3ff' }}>
                  <Clock size={12} />
                  <span>{airingCountdown}</span>
                </span>
              )}
              {anime.type && <span className="spot-meta-frost">{anime.type}</span>}
              {anime.genres.slice(0, 3).map((g) => (
                <Link
                  key={g}
                  to={`/anime?genre=${encodeURIComponent(g)}`}
                  className="spot-meta-frost"
                >
                  {g}
                </Link>
              ))}
            </div>

            <div className="detail-hero-synopsis-wrap">
              <RichText
                text={anime.synopsis}
                mode={expandedSyn ? 'blocks' : 'compact'}
                collapseBreaks={!expandedSyn}
                as={expandedSyn ? 'div' : 'p'}
                className="detail-hero-synopsis"
                style={{
                  display: expandedSyn ? 'block' : '-webkit-box',
                  WebkitBoxOrient: 'vertical',
                  WebkitLineClamp: expandedSyn ? undefined : 3,
                  overflow: 'hidden',
                }}
              />
              {toPlainText(anime.synopsis, true).length > 160 && (
                <button
                  type="button"
                  className="detail-hero-syn-toggle"
                  onClick={() => setExpandedSyn((p) => !p)}
                >
                  {expandedSyn ? 'Show less' : 'More'}
                </button>
              )}
            </div>

            <div className="detail-hero-actions">
              <CrystalGlassButton
                asChild
                variant="clear"
                size="lg"
                transparency={0.18}
                blur={18}
                className="detail-hero-watch-btn !h-[46px] !px-6"
              >
                <Link to={`/anime/${anime.routeId}?ep=1`}>
                  <Play size={17} fill="currentColor" />
                  <span>{t('detail.watchNow')}</span>
                </Link>
              </CrystalGlassButton>

              <LibraryStatusTrigger routeId={anime.routeId} anime={anime} variant="hero" className="detail-action-circle" />

              <CrystalGlassButton
                type="button"
                variant="clear"
                size="icon"
                transparency={0.18}
                blur={18}
                className={`detail-action-circle !w-[38px] !h-[38px] !min-w-[38px] !max-w-[38px] md:!w-[46px] md:!h-[46px] md:!min-w-[46px] md:!max-w-[46px] !px-0${notifyOn ? ' is-alert-active' : ''}`}
                aria-pressed={notifyOn}
                aria-label="Episode notifications"
                title={notifyOn ? 'Notifying' : 'Notify'}
                onClick={(e) => {
                  const next = !notifyOn;
                  const targetId = Number(anime.anilistId ?? anime.id);
                  triggerLiquidShockwave(e.currentTarget, '178, 156, 224');
                  if (!user || !apiClient.isAuthenticated()) {
                    queueAuthAction(
                      {
                        type: 'toggle_alert',
                        anilistId: targetId,
                        animeTitle: anime.title,
                        routeId: anime.routeId,
                        posterUrl: anime.poster,
                        enabled: next,
                      },
                      'Please sign in to enable episode notifications.'
                    );
                    return;
                  }
                  setNotifyOn(next);
                  void apiClient.setAnimeAlertSubscribed({
                    anilistId: targetId,
                    animeTitle: anime.title,
                    routeId: anime.routeId,
                    posterUrl: anime.poster,
                    enabled: next,
                  });
                  showToast(next ? 'Episode alerts enabled' : 'Episode alerts off');
                }}
              >
                <Bell size={17} />
              </CrystalGlassButton>

              <CrystalGlassButton
                type="button"
                variant="clear"
                size="icon"
                transparency={0.18}
                blur={18}
                className="detail-action-circle !w-[38px] !h-[38px] !min-w-[38px] !max-w-[38px] md:!w-[46px] md:!h-[46px] md:!min-w-[46px] md:!max-w-[46px] !px-0"
                aria-label="Share anime"
                title="Share"
                onClick={() => {
                  navigator.clipboard?.writeText(window.location.href).catch(() => { });
                  showToast('Link copied to clipboard');
                }}
              >
                <Share2 size={17} />
              </CrystalGlassButton>

              {resolvedAnime?.externalIds.imdbId && (
                <CrystalGlassButton
                  asChild
                  variant="clear"
                  size="icon"
                  transparency={0.18}
                  blur={18}
                  className="detail-action-circle !w-[38px] !h-[38px] !min-w-[38px] !max-w-[38px] md:!w-[46px] md:!h-[46px] md:!min-w-[46px] md:!max-w-[46px] !px-0"
                >
                  <a
                    href={`https://www.imdb.com/title/${resolvedAnime.externalIds.imdbId}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="View on IMDb"
                    title={`IMDb: ${resolvedAnime.externalIds.imdbId}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 900,
                      fontSize: 10,
                      color: '#f5c518',
                      letterSpacing: -0.2,
                    }}
                  >
                    IMDb
                  </a>
                </CrystalGlassButton>
              )}

              <CrystalGlassButton
                type="button"
                variant="clear"
                size="lg"
                transparency={0.18}
                blur={18}
                className="watch-pill detail-hero-like-pill !h-[46px] !px-[18px]"
                aria-pressed={isLiked}
                aria-busy={isLiking}
                aria-label={isLiked ? 'Unlike this anime' : 'Like this anime'}
                title={likeDiagnostic || (isLiked ? 'Remove like' : 'Like anime')}
                disabled={isLiking}
                onClick={() => {
                  void toggleLike();
                }}
                style={{ gap: 6 }}
              >
                <Heart size={16} fill={isLiked ? 'currentColor' : 'none'} />
                <span>{isLiking ? '...' : realLikeCount.toLocaleString()}</span>
              </CrystalGlassButton>
            </div>

            {likeDiagnostic && (
              <p className="ytw-ab-diagnostic" role="status" style={{ marginTop: 10 }}>
                {likeDiagnostic}
              </p>
            )}

            {/* Detail Underline Tabs */}
            <div className="underline-tabs" style={{ marginTop: 24 }}>
              {(
                [
                  { id: 'episodes', label: t('detail.episodes'), count: allEpisodes.length, icon: <List size={14} /> },
                  { id: 'related', label: t('detail.related'), count: relatedTitles.length, icon: <Film size={14} /> },
                  { id: 'similar', label: t('detail.moreLikeThis'), icon: <Sparkles size={14} /> },
                  { id: 'comments', label: t('detail.comments'), count: community?.reviews.reviews.length || undefined, icon: <MessageSquare size={14} /> },
                  { id: 'downloads', label: t('detail.downloads'), icon: <Download size={14} /> },
                ] as { id: DetailTab; label: string; count?: number; icon: React.ReactNode }[]
              ).map((tb) => (
                <button
                  key={tb.id}
                  type="button"
                  className={`underline-tab ${activeTab === tb.id ? 'is-active' : ''}`}
                  onClick={() => setActiveTab(tb.id)}
                >
                  {tb.icon}
                  <span>{tb.label}</span>
                  {tb.count !== undefined && (
                    <span className="underline-tab__count">{tb.count.toLocaleString()}</span>
                  )}
                </button>
              ))}
            </div>

            {activeTab === 'episodes' && (
              <div style={{ marginTop: 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {arcs.length > 1 && (
                    <GlassDropdownMenu>
                      <GlassDropdownMenuTrigger className="watch-pill !h-9 !px-3.5 justify-between w-full max-w-xs">
                        <span className="inline-flex items-center gap-2">
                          <BookOpen size={14} />
                          <span>{arcFilter === 'all' ? t('detail.allArcs') : arcFilter}</span>
                        </span>
                        <ChevronDown size={14} />
                      </GlassDropdownMenuTrigger>
                      <GlassDropdownMenuContent align="start">
                        <GlassDropdownMenuItem onSelect={() => setArcFilter('all')}>
                          <span className="flex-1">{t('detail.allArcs')}</span>
                          {arcFilter === 'all' && <Check size={14} />}
                        </GlassDropdownMenuItem>
                        {arcs.map((a) => (
                          <GlassDropdownMenuItem key={a} onSelect={() => setArcFilter(a)}>
                            <span className="flex-1">{a}</span>
                            {arcFilter === a && <Check size={14} />}
                          </GlassDropdownMenuItem>
                        ))}
                      </GlassDropdownMenuContent>
                    </GlassDropdownMenu>
                  )}

                  <div className="browse-search-pill" style={{ width: '100%', height: 38, borderRadius: 12 }}>
                    <Search size={14} style={{ opacity: 0.6, flexShrink: 0 }} />
                    <input
                      type="text"
                      value={epSearch}
                      aria-label={t('detail.searchEpisodes')}
                      onChange={(e) => setEpSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' && epSearch) {
                          setEpSearch('');
                          setDebouncedEpSearch('');
                        }
                      }}
                      placeholder={t('detail.searchEpisodes')}
                    />
                    {epSearch && (
                      <button
                        type="button"
                        aria-label="Clear episode search"
                        onClick={() => {
                          setEpSearch('');
                          setDebouncedEpSearch('');
                        }}
                        style={{
                          border: 0,
                          background: 'transparent',
                          color: 'inherit',
                          cursor: 'pointer',
                          padding: 2,
                          display: 'inline-flex',
                          opacity: 0.75,
                        }}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  <div className="ep-toolbar" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <GlassDropdownMenu>
                      <GlassDropdownMenuTrigger
                        className="watch-pill !px-3 !text-xs"
                        aria-label={`Sort episodes: ${sortOrder === 'oldest' ? 'Oldest first' : 'Newest first'}`}
                      >
                        <ArrowDownUp size={13} />
                        <span>{sortOrder === 'oldest' ? t('detail.oldest') : t('detail.newest')}</span>
                        <ChevronDown size={12} />
                      </GlassDropdownMenuTrigger>
                      <GlassDropdownMenuContent align="start">
                        <GlassDropdownMenuItem onSelect={() => setSortOrder('oldest')}>
                          <span className="flex-1">{t('detail.oldest')}</span>
                          {sortOrder === 'oldest' && <Check size={14} />}
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem onSelect={() => setSortOrder('newest')}>
                          <span className="flex-1">{t('detail.newest')}</span>
                          {sortOrder === 'newest' && <Check size={14} />}
                        </GlassDropdownMenuItem>
                      </GlassDropdownMenuContent>
                    </GlassDropdownMenu>

                    <div className="detail-layout-toggle" role="group" aria-label="Episode layout">
                      <button
                        type="button"
                        className="detail-layout-toggle__btn"
                        aria-pressed={episodeLayout === 'list'}
                        aria-label="List view"
                        onClick={() => setEpisodeLayout('list')}
                      >
                        <List size={13} />
                        <span>List</span>
                      </button>
                      <button
                        type="button"
                        className="detail-layout-toggle__btn"
                        aria-pressed={episodeLayout === 'grid'}
                        aria-label="Grid view"
                        onClick={() => setEpisodeLayout('grid')}
                      >
                        <Grid size={13} />
                        <span>Grid</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={hideSpoilerThumbs}
                      aria-label="Toggle spoiler thumbnails"
                      title={hideSpoilerThumbs ? 'Show episode thumbnails' : 'Hide episode thumbnails'}
                      onClick={() => setHideSpoilerThumbs((p) => !p)}
                      style={{ padding: '0 10px' }}
                    >
                      {hideSpoilerThumbs ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>

                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={hideFiller}
                      onClick={() => {
                        setHideFiller((prev) => {
                          const next = !prev;
                          if (next && classificationFilter === 'filler') {
                            setClassificationFilter('all');
                          }
                          return next;
                        });
                      }}
                    >
                      <span>{t('detail.hideFiller')}</span>
                      <span style={{ opacity: 0.65 }}>{fillerCount}</span>
                    </button>

                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={skipFiller}
                      title="Skip filler episodes automatically during Next / Previous navigation in the player"
                      onClick={() => {
                        const next = !skipFiller;
                        setPlayerPrefs((p) => ({ ...p, skipFiller: next }));
                        showToast(next ? 'Skip filler enabled for player navigation' : 'Skip filler disabled');
                      }}
                    >
                      <span>{t('detail.skipFiller')}</span>
                    </button>

                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={audioFilter === 'sub'}
                      onClick={() => setAudioFilter((p) => (p === 'sub' ? 'all' : 'sub'))}
                    >
                      <span>{t('detail.subOnly')}</span>
                      <span style={{ opacity: 0.65 }}>{confirmedSubCount.toLocaleString()}</span>
                    </button>

                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={audioFilter === 'dub'}
                      title={
                        confirmedDubCount === 0
                          ? 'No per-episode dub availability metadata reported by providers'
                          : 'Filter episodes with confirmed dub audio'
                      }
                      onClick={() => setAudioFilter((p) => (p === 'dub' ? 'all' : 'dub'))}
                    >
                      <span>{t('detail.dubOnly')}</span>
                      <span style={{ opacity: 0.65 }}>{confirmedDubCount.toLocaleString()}</span>
                    </button>

                    {hasActiveEpisodeFilters && (
                      <button
                        type="button"
                        className="watch-pill"
                        onClick={resetEpisodeFilters}
                      >
                        <RotateCcw size={12} />
                        <span>Reset filters</span>
                      </button>
                    )}
                  </div>

                  <div className="ep-canon-filters" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11.5, color: 'rgb(var(--c-text2))', paddingTop: 2 }}>
                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={classificationFilter === 'all'}
                      onClick={() => setClassificationFilter('all')}
                      style={{ padding: '0 12px' }}
                    >
                      <span>All</span>
                    </button>
                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={classificationFilter === 'canon'}
                      onClick={() => setClassificationFilter((p) => (p === 'canon' ? 'all' : 'canon'))}
                      style={{ padding: '0 12px' }}
                    >
                      <i style={{ color: '#4ade80' }}>●</i>
                      <span>Canon: Main story</span>
                      {canonCount > 0 && <span style={{ opacity: 0.65 }}>{canonCount}</span>}
                    </button>
                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={classificationFilter === 'mixed'}
                      onClick={() => setClassificationFilter((p) => (p === 'mixed' ? 'all' : 'mixed'))}
                      style={{ padding: '0 12px' }}
                    >
                      <i style={{ color: '#facc15' }}>●</i>
                      <span>Mixed: Canon + filler</span>
                      {mixedCount > 0 && <span style={{ opacity: 0.65 }}>{mixedCount}</span>}
                    </button>
                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={classificationFilter === 'filler'}
                      onClick={() => {
                        setClassificationFilter((p) => {
                          const next = p === 'filler' ? 'all' : 'filler';
                          if (next === 'filler' && hideFiller) {
                            setHideFiller(false);
                          }
                          return next;
                        });
                      }}
                      style={{ padding: '0 12px' }}
                    >
                      <i style={{ color: '#fb7185' }}>●</i>
                      <span>Filler: Anime-original</span>
                      {fillerCount > 0 && <span style={{ opacity: 0.65 }}>{fillerCount}</span>}
                    </button>
                  </div>
                </div>

                {/* Catalogue Completeness and Count Bar */}
                {(episodesData || allEpisodes.length > 0) && (
                  <div style={{ margin: '14px 0 8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, padding: '10px 14px', borderRadius: 12, background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.07)' }}>
                    <div style={{ fontSize: 13, color: 'rgba(255, 255, 255, 0.8)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span>
                        Showing <strong>{filteredEpisodes.length.toLocaleString()}</strong> of <strong>{allEpisodes.length.toLocaleString()}</strong> catalogue episodes
                      </span>
                      {(episodesData?.completenessStatus === 'complete' || (allEpisodes.length > 0 && allEpisodes.every((e) => e.metadataVerified === true && e.source !== 'GENERATED_FALLBACK'))) && (
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(74, 222, 128, 0.15)', color: '#4ade80', fontWeight: 600 }}>
                          Complete Verified Catalogue
                        </span>
                      )}
                      {episodesData?.completenessStatus === 'partial' && (
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(250, 204, 21, 0.15)', color: '#facc15', fontWeight: 600 }}>
                          Partial Metadata ({(episodesData.verifiedRecordsCount ?? 0)} of {(episodesData.airedEpisodeCount || allEpisodes.length)} Verified)
                        </span>
                      )}
                      {(episodesData?.completenessStatus === 'fallback_generated' || (allEpisodes.length > 0 && allEpisodes.some((e) => e.source === 'GENERATED_FALLBACK') && episodesData?.completenessStatus !== 'partial')) && (
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', fontWeight: 600 }}>
                          Catalogue Available ({allEpisodes.length} Released Episodes)
                        </span>
                      )}
                      {episodesData?.completenessStatus === 'resolving' && allEpisodes.length === 0 && (
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(96, 165, 250, 0.15)', color: '#60a5fa', fontWeight: 600 }}>
                          Airing Schedule / Upcoming
                        </span>
                      )}
                      {episodesData?.completenessStatus === 'not_applicable' && (
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(192, 132, 252, 0.15)', color: '#c084fc', fontWeight: 600 }}>
                          Single Installment Feature
                        </span>
                      )}
                      {(episodesData?.completenessStatus === 'metadata_unavailable' || episodesData?.completenessStatus === 'unavailable') && allEpisodes.length === 0 && (
                        <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(148, 163, 184, 0.15)', color: '#94a3b8', fontWeight: 600 }}>
                          Detailed Episode Listing Pending
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Episode Range Selector for Long Series (e.g. One Piece, Bleach) */}
                {epChunks.length > 0 && !debouncedEpSearch.trim() && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0 14px' }}>
                    <button
                      type="button"
                      className="watch-pill"
                      aria-pressed={epRange === 'all'}
                      onClick={() => setEpRange('all')}
                      style={{ height: 30, fontSize: 11.5, padding: '0 12px' }}
                    >
                      All ({allEpisodes.length.toLocaleString()})
                    </button>
                    {epChunks.map((chunk) => (
                      <button
                        key={chunk.label}
                        type="button"
                        className="watch-pill"
                        aria-pressed={epRange === chunk.label}
                        onClick={() => setEpRange(chunk.label)}
                        style={{ height: 30, fontSize: 11.5, padding: '0 12px' }}
                      >
                        {chunk.label}
                      </button>
                    ))}
                  </div>
                )}

                {filteredEpisodes.length === 0 ? (
                  <div style={{ padding: '36px 20px', textAlign: 'center', background: 'rgba(255,255,255,0.03)', borderRadius: 14, marginTop: 14, border: '1px solid rgba(255,255,255,0.07)' }}>
                    <p style={{ margin: 0, fontSize: 14, color: 'rgba(255,255,255,0.78)', lineHeight: 1.6 }}>
                      {audioFilter === 'dub' && confirmedDubCount === 0
                        ? 'No episodes with confirmed dub metadata. Upstream episode metadata providers do not report per-episode dub availability for this series.'
                        : epSearch
                          ? `No episodes matching "${epSearch}".`
                          : hasActiveEpisodeFilters
                            ? 'No episodes match the active filters.'
                            : episodesData?.completenessStatus === 'resolving'
                              ? 'This title is scheduled or currently preparing its release. Episode listings and air schedules will appear as broadcast dates approach.'
                              : episodesData?.completenessStatus === 'not_applicable'
                                ? 'This release is a single installment or non-episodic feature.'
                                : 'No episode records available for this selection.'}
                    </p>
                    {hasActiveEpisodeFilters && (
                      <button
                        type="button"
                        className="watch-pill"
                        onClick={resetEpisodeFilters}
                        style={{ marginTop: 14 }}
                      >
                        <RotateCcw size={12} />
                        <span>Reset filters</span>
                      </button>
                    )}
                  </div>
                ) : episodeLayout === 'grid' ? (
                  <div className="detail-ep-cards-grid" data-layout="grid">
                    {filteredEpisodes.slice(0, epLimit).map((ep) => {
                      const isSelected = selectedEpisodeNumber === ep.number;
                      const thumbSrc = ep.thumbnail || anime?.banner || anime?.poster || anime?.cover || null;
                      return (
                        <Link
                          key={`${ep.season}-${ep.number}`}
                          to={`/anime/${anime.routeId}?ep=${ep.number}`}
                          className={`detail-ep-grid-card ${isSelected ? 'is-selected' : ''}`}
                          onClick={() => setSelectedEpisodeNumber(ep.number)}
                        >
                          <div className="detail-ep-grid-card__thumb">
                            <EpisodeThumbnail
                              src={thumbSrc}
                              alt={ep.title}
                              episodeNumber={ep.number}
                              hideThumbs={hideSpoilerThumbs}
                              fontSize={28}
                            />
                            <span className="detail-ep-badge-tl">
                              <span style={{ width: 6, height: 6, borderRadius: '50%', background: kindColor(ep.kind) }} />
                              <span>EP {ep.number}</span>
                            </span>
                            {ep.kind !== 'unknown' && (
                              <span
                                className="detail-ep-badge-bl"
                                style={{ color: kindColor(ep.kind), textTransform: 'capitalize' }}
                              >
                                {ep.kind}
                              </span>
                            )}
                            {ep.duration && <span className="detail-ep-duration">{ep.duration}</span>}
                          </div>

                          <div className="detail-ep-grid-card__body">
                            <div className="detail-ep-grid-card__title" title={ep.title}>
                              {ep.title}
                            </div>
                            <div className="detail-ep-grid-card__meta">
                              {ep.hasSub && <span>SUB</span>}
                              {ep.hasDub && <span>· DUB</span>}
                              {ep.aired && <span>{ep.hasSub || ep.hasDub ? `· ${ep.aired}` : ep.aired}</span>}
                            </div>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                ) : (
                  <div className="detail-ep-list" data-layout="list">
                    {filteredEpisodes.slice(0, epLimit).map((ep) => {
                      const isSelected = selectedEpisodeNumber === ep.number;
                      const thumbSrc = ep.thumbnail || anime?.banner || anime?.poster || anime?.cover || null;
                      return (
                        <Link
                          key={`${ep.season}-${ep.number}`}
                          to={`/anime/${anime.routeId}?ep=${ep.number}`}
                          className={`detail-ep-row ${isSelected ? 'is-selected' : ''}`}
                          onClick={() => setSelectedEpisodeNumber(ep.number)}
                        >
                          <div className="detail-ep-thumb">
                            <EpisodeThumbnail
                              src={thumbSrc}
                              alt={ep.title}
                              episodeNumber={ep.number}
                              hideThumbs={hideSpoilerThumbs}
                              fontSize={28}
                            />
                            <span className="detail-ep-badge-tl">
                              <span style={{ width: 6, height: 6, borderRadius: '50%', background: kindColor(ep.kind) }} />
                              <span>EP {ep.number}</span>
                            </span>
                            {ep.duration && <span className="detail-ep-duration">{ep.duration}</span>}
                          </div>

                          <div className="detail-ep-row__body">
                            <div className="detail-ep-row__head">
                              <span className="detail-ep-row__num">EP {ep.number}</span>
                              <span className="detail-ep-row__title">{ep.title}</span>
                            </div>
                            {ep.synopsis && (
                              <RichText
                                text={ep.synopsis}
                                mode="compact"
                                collapseBreaks
                                as="p"
                                style={{
                                  margin: 0,
                                  fontSize: 12.5,
                                  color: 'rgb(var(--c-text2))',
                                  display: '-webkit-box',
                                  WebkitBoxOrient: 'vertical',
                                  WebkitLineClamp: 2,
                                  overflow: 'hidden',
                                  lineHeight: 1.45,
                                }}
                              />
                            )}
                            <div className="detail-ep-row__meta">
                              {ep.kind !== 'unknown' && (
                                <span
                                  className="detail-ep-kind-pill"
                                  style={{ color: kindColor(ep.kind), borderColor: `${kindColor(ep.kind)}55` }}
                                >
                                  {ep.kind}
                                </span>
                              )}
                              {ep.hasSub && <span className="detail-ep-kind-pill">SUB</span>}
                              {ep.hasDub && <span className="detail-ep-kind-pill">DUB</span>}
                              {ep.duration && <span>{ep.duration}</span>}
                              {ep.aired && <span>{ep.aired}</span>}
                            </div>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )}

                {filteredEpisodes.length > epLimit && (
                  <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
                    <button
                      type="button"
                      className="watch-pill"
                      onClick={() => setEpLimit((n) => n + 60)}
                      style={{ height: 40, padding: '0 20px' }}
                    >
                      <span>
                        Load more episodes (
                        {(filteredEpisodes.length - epLimit).toLocaleString()} remaining)
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'related' && (
              <div className="browse-grid" style={{ marginTop: 18 }}>
                {relatedTitles.map((r) => (
                  <AnimeCard key={r.routeId} anime={r} variant="grid" />
                ))}
              </div>
            )}

            {activeTab === 'similar' && (
              <div className="browse-grid" style={{ marginTop: 18 }}>
                {similarTitles.map((s) => (
                  <AnimeCard key={s.routeId} anime={s} variant="grid" />
                ))}
              </div>
            )}

            {activeTab === 'comments' && (
              <div style={{ marginTop: 18 }}>
                <ExternalReviewsSectionContent
                  reviewsData={community?.reviews}
                  loading={communityLoading}
                  error={communityError}
                />
              </div>
            )}

            {activeTab === 'downloads' && (
              <div className="settings-card" style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 16 }}>Direct offline episode packages</h3>
                <p style={{ margin: 0, fontSize: 13, color: 'rgb(var(--c-text2))' }}>
                  Select a stream encode for offline playback.
                </p>
                {filteredEpisodes.slice(0, 5).map((ep) => (
                  <div
                    key={ep.number}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'rgba(255,255,255,0.04)',
                    }}
                  >
                    <span style={{ fontSize: 13.5, fontWeight: 600 }}>
                      EP {ep.number} — {ep.title} (1080p MP4)
                    </span>
                    <a
                      href="/assets/media/sample-episode.mp4"
                      download={`${anime.slug}-ep-${ep.number}.mp4`}
                      className="watch-pill"
                    >
                      <Download size={13} />
                      <span>Download</span>
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
