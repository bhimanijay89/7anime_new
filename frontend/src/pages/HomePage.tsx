import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Captions,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  Mic,
  Play,
  Star,
  X,
} from 'lucide-react';
import {
  CrystalGlassButton,
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from '@/src/components/liquid-glass';
import { useApp } from '@/src/context/AppContext';
import {
  FACETS,
  getDisplayTitle,
} from '@/src/data/catalogHelpers';
import type { AnimeTitle } from '@/src/types/anime';
import { AnimeCard } from '@/src/components/AnimeCard';
import { RichText } from '@/src/components/RichText';
import { LibraryStatusTrigger } from '@/src/components/LibraryStatusTrigger';
import { MediaCarousel } from '@/src/components/MediaCarousel';
import { UpcomingCarousel } from '@/src/components/UpcomingCarousel';
import { AvatarBadge, formatTimeSec } from '@/src/components/BrandMark';
import {
  formatUpcomingCountdown,
  sortUpcomingAnime,
} from '@/src/utils/homeSchedule';
import { useDominantColor } from '@/src/utils/colorExtract';
import { AniListService, type HomepageFeedData } from '@/src/services/anilist';
import { SpotlightSkeleton, RailSkeleton, ErrorState } from '@/src/components/Skeletons';
import { apiClient } from '@/src/services/apiClient';
import { EpisodeThumbnail } from '@/src/components/EpisodeThumbnail';
import {
  getOptimizedBannerProps,
  getOptimizedThumbProps,
  handleOptimizedImageError,
} from '@/src/utils/optimizeImage';
import type { RecentAiredEpisodeItem } from '@7anime/shared';

export const HomePage: React.FC = () => {
  const {
    t,
    dir,
    timeZone,
    contentPrefs,
    library,
    backupBannerDismissed,
    dismissBackupBanner,
  } = useApp();

  const [slideIdx, setSlideIdx] = useState(0);
  const [loadedSlides, setLoadedSlides] = useState<number[]>([0]);
  const [paused, setPaused] = useState(false);

  // Rail selectors
  const [selectedGenre, setSelectedGenre] = useState<string>('Romance');
  const [newFormat, setNewFormat] = useState<'Animes' | 'Movies' | 'OVAs'>('Animes');

  const [feedData, setFeedData] = useState<HomepageFeedData | null>(null);
  const [recentAiring, setRecentAiring] = useState<RecentAiredEpisodeItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [failedHeroSlides, setFailedHeroSlides] = useState<Record<string, boolean>>({});

  const loadFeed = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    // Fire recent-airing enrichment without blocking above-the-fold Spotlight or AniList rails
    void apiClient
      .getRecentAiring(1, 12)
      .then((recent) => {
        if (Array.isArray(recent) && recent.length > 0) {
          setRecentAiring(recent);
        }
      })
      .catch(() => {});

    try {
      const feed = await AniListService.getHomepageFeed();
      setFeedData(feed);
    } catch (err: unknown) {
      console.error('[HomePage] Failed to fetch AniList homepage feed:', err);
      const errMsg = err instanceof Error ? err.message : 'Failed to load live catalog from AniList';
      setError(errMsg);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const [spotlightLogos, setSpotlightLogos] = useState<Record<string, string>>({});
  const [batchLogosSettled, setBatchLogosSettled] = useState(false);

  useEffect(() => {
    loadFeed();
  }, []);

  const slides = useMemo(() => {
    if (!feedData) return [];
    return feedData.spotlight.length > 0 ? feedData.spotlight : feedData.trending;
  }, [feedData]);

  // Fetch genuine transparent TMDB logos asynchronously for spotlight carousel slides
  useEffect(() => {
    if (slides.length === 0) return;
    let cancelled = false;
    setBatchLogosSettled(false);
    const ids = slides.map((s) => s.id);
    apiClient
      .getBatchLogos(ids)
      .then((logosMap) => {
        if (cancelled) return;
        const map: Record<string, string> = {};
        for (const [id, logoObj] of Object.entries(logosMap)) {
          if (logoObj?.logoUrl) {
            map[id] = logoObj.logoUrl;
          }
        }
        setSpotlightLogos(map);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setBatchLogosSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [slides]);

  const activeSlide = slides[slideIdx] ?? slides[0];
  const [spotlightLogoError, setSpotlightLogoError] = useState(false);

  // Reset image error state whenever active carousel slide changes
  useEffect(() => {
    setSpotlightLogoError(false);
  }, [activeSlide?.id]);

  // Fallback single-logo fetch only after batch request finishes without a hit for the active slide
  useEffect(() => {
    if (!batchLogosSettled || !activeSlide?.id) return;
    const strId = String(activeSlide.id);
    if (!spotlightLogos[strId] && !activeSlide.logo) {
      apiClient
        .getLogo(activeSlide.id)
        .then((res) => {
          if (res?.logoUrl) {
            setSpotlightLogos((prev) => ({ ...prev, [strId]: res.logoUrl }));
          }
        })
        .catch(() => {});
    }
  }, [batchLogosSettled, activeSlide?.id, activeSlide?.logo, spotlightLogos]);

  useEffect(() => {
    if (paused || slides.length <= 1) return;
    const id = window.setInterval(() => {
      setSlideIdx((prev) => {
        const next = (prev + 1) % slides.length;
        setLoadedSlides((loaded) => (loaded.includes(next) ? loaded : [...loaded, next]));
        return next;
      });
    }, 6500);
    return () => window.clearInterval(id);
  }, [paused, slides.length]);

  const topAnimes = useMemo(() => {
    if (!feedData) return [];
    return feedData.trending;
  }, [feedData]);

  const topMovies = useMemo(() => {
    if (!feedData) return [];
    return feedData.movies;
  }, [feedData]);

  const topByGenre = useMemo(() => {
    if (!feedData) return [];
    const pool = [...feedData.popular, ...feedData.trending, ...feedData.topRated];
    const matches = pool.filter((a) =>
      a.genres.some((g) => g.toLowerCase() === selectedGenre.toLowerCase())
    );
    return matches.length > 0 ? matches : pool.slice(0, 18);
  }, [feedData, selectedGenre]);

  const newAnimes = useMemo(() => {
    if (!feedData) return [];
    if (newFormat === 'Movies') {
      return feedData.movies;
    }
    if (newFormat === 'OVAs') {
      const ova = feedData.airing.filter((a) =>
        ['OVA', 'ONA', 'SPECIAL'].includes(a.type.toUpperCase())
      );
      return ova.length > 0 ? ova : feedData.airing;
    }
    return feedData.airing;
  }, [feedData, newFormat]);

  const upcomingAnticipated = useMemo(() => {
    if (!feedData) return [];
    return sortUpcomingAnime(feedData.upcoming).slice(0, 18);
  }, [feedData]);

  const latestEpisodes = useMemo(() => {
    if (recentAiring.length > 0) {
      return recentAiring.map((ep) => ({
        routeId: ep.routeId,
        title: ep.title,
        episode: ep.episode,
        thumbnail: ep.thumbnail || ep.poster || null,
        duration: ep.duration || '24m',
        timeAgo: ep.timeAgoText || 'Recently',
        hasSub: ep.hasSub,
        hasDub: ep.hasDub,
      }));
    }
    if (!feedData) return [];
    return feedData.airing.slice(0, 12).map((a) => ({
      routeId: a.routeId,
      title: a.title,
      episode: a.subCount || 1,
      thumbnail: a.poster || a.banner,
      duration: typeof a.duration === 'string' ? a.duration : '24:00',
      timeAgo: 'Recently',
      hasSub: true,
      hasDub: a.dubCount > 0,
    }));
  }, [recentAiring, feedData]);

  const commentsToShow = useMemo(() => {
    if (!feedData) return [];
    const animePool = [...feedData.trending, ...feedData.popular];
    const presets = [
      { name: 'KageSenshi', vip: true, color: '#6366f1', text: 'Animation quality this season has completely blown me away. Absolute 10/10 adaptation.' },
      { name: 'AoiYukari', vip: false, color: '#ec4899', text: 'The soundtrack in episode 4 gave me literal goosebumps. Rewatching this sequence immediately.' },
      { name: 'ZeroTwoFan', vip: true, color: '#10b981', text: 'Pacing has been crisp and true to the manga source. Studio did an amazing job with the cinematography.' },
      { name: 'Riku99', vip: false, color: '#f59e0b', text: 'Cannot wait for next week’s drop! The cliffhanger ending was insane.' },
      { name: 'VashTheStampede', vip: true, color: '#8b5cf6', text: 'Hands down my favorite release of the year so far. Highly recommend watching with subs!' },
      { name: 'SakuraBlossom', vip: false, color: '#06b6d4', text: 'The emotional depth of the main character arc is written so genuinely well.' },
    ];
    return presets.map((u, i) => {
      const anime = animePool[i % animePool.length] ?? feedData.spotlight[0];
      return {
        id: `comm-live-${i}`,
        username: u.name,
        avatar: null,
        avatarColor: u.color,
        isVip: u.vip,
        timeAgo: `${(i + 1) * 12}m ago`,
        episode: anime ? (anime.subCount || 1) : null,
        body: u.text,
        mediaUrl: null,
        animeTitle: anime?.title ?? 'Anime',
        routeId: anime?.routeId ?? 'anime',
        poster: anime?.poster ?? '',
        likes: (6 - i) * 14 + 7,
      };
    });
  }, [feedData]);

  const activeHeroUsesPoster = Boolean(
    activeSlide && (!activeSlide.banner || failedHeroSlides[activeSlide.routeId])
  );
  const currentBanner = activeSlide
    ? activeHeroUsesPoster
      ? (activeSlide.poster || activeSlide.cover)
      : (activeSlide.banner ?? activeSlide.poster ?? activeSlide.cover)
    : undefined;
  const heroMood = useDominantColor(currentBanner, true);

  const prevSlide = useCallback(() => {
    if (slides.length <= 1) return;
    setSlideIdx((prev) => {
      const target = (prev - 1 + slides.length) % slides.length;
      setLoadedSlides((loaded) => (loaded.includes(target) ? loaded : [...loaded, target]));
      return target;
    });
  }, [slides.length]);

  const nextSlide = useCallback(() => {
    if (slides.length <= 1) return;
    setSlideIdx((prev) => {
      const target = (prev + 1) % slides.length;
      setLoadedSlides((loaded) => (loaded.includes(target) ? loaded : [...loaded, target]));
      return target;
    });
  }, [slides.length]);

  return (
    <div className="home" style={{ ['--hero-mood' as string]: heroMood }}>
      <div className="home-mood-wash" aria-hidden="true" />
      {!backupBannerDismissed && (
        <div className="backup-domain">
          <div className="backup-domain__bar">
            <span className="backup-domain__text">
              <a href="https://7anime.ct.ws" target="_blank" rel="noreferrer" className="backup-domain__link">
                7anime.ct.ws
              </a>{' '}
              {t('home.backupDomain')}
            </span>
            <button
              type="button"
              className="backup-domain__close"
              aria-label="Dismiss backup domain notice"
              onClick={dismissBackupBanner}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {error && !feedData && (
        <ErrorState
          title="Live Catalog Unavailable"
          message={error}
          onRetry={loadFeed}
        />
      )}

      {/* Hero Spotlight Carousel */}
      {isLoading ? (
        <SpotlightSkeleton />
      ) : activeSlide ? (
        <section
          className="spot"
          aria-label="Featured spotlight"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') prevSlide();
            if (e.key === 'ArrowRight') nextSlide();
          }}
          tabIndex={0}
        >
          <div className="spot-visual">
            {currentBanner && (() => {
              const ambientOpt = getOptimizedThumbProps(currentBanner, 640);
              return (
                <div className="spot-ambient">
                  <img
                    src={ambientOpt.src}
                    alt=""
                    width={640}
                    height={360}
                    className="spot-ambient-image"
                    crossOrigin="anonymous"
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={(e) => handleOptimizedImageError(e, currentBanner)}
                  />
                </div>
              );
            })()}

            <div className="spot-stage">
              <div
                className="spot-track"
                style={{
                  transform: `translateX(${dir === 'rtl' ? slideIdx * 100 : -slideIdx * 100}%)`,
                }}
              >
                {slides.map((slide, idx) => {
                  const displayTitle = getDisplayTitle(
                    slide,
                    contentPrefs.titleLanguage === 'original'
                  );
                  const isFirstSlide = idx === 0;
                  const isActiveSlide = idx === slideIdx;
                  const shouldMountImage = isActiveSlide || loadedSlides.includes(idx);
                  const coverFallbackUrl = slide.poster || slide.cover || '';
                  const usingPosterFallback = !slide.banner || Boolean(failedHeroSlides[slide.routeId]);
                  const rawHeroUrl = usingPosterFallback ? coverFallbackUrl : slide.banner!;
                  const heroOpt = getOptimizedBannerProps(rawHeroUrl);
                  return (
                    <div key={slide.routeId} className="spot-slide">
                      <div className="spot-visual-art">
                        {shouldMountImage && rawHeroUrl && (
                          <img
                            src={heroOpt.src}
                            srcSet={heroOpt.srcSet}
                            sizes={heroOpt.srcSet ? heroOpt.sizes : undefined}
                            alt={displayTitle}
                            width={1280}
                            height={540}
                            className={usingPosterFallback ? 'is-poster-fallback' : undefined}
                            crossOrigin="anonymous"
                            referrerPolicy="no-referrer"
                            loading={isFirstSlide || isActiveSlide ? 'eager' : 'lazy'}
                            decoding={isActiveSlide ? 'sync' : 'async'}
                            fetchPriority={isFirstSlide || isActiveSlide ? 'high' : 'low'}
                            onError={(e) => {
                              handleOptimizedImageError(e, rawHeroUrl, coverFallbackUrl || undefined, () => {
                                if (!usingPosterFallback && coverFallbackUrl) {
                                  setFailedHeroSlides((prev) => ({ ...prev, [slide.routeId]: true }));
                                }
                              });
                            }}
                          />
                        )}
                        <div className="spot-cinematic-grade" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="spot-body">
            <div className="spot-copy">
              {(() => {
                const activeLogo = !spotlightLogoError
                  ? (spotlightLogos[String(activeSlide.id)] || activeSlide.logo) || undefined
                  : undefined;
                return activeLogo ? (
                  <img
                    src={activeLogo}
                    alt={getDisplayTitle(activeSlide, contentPrefs.titleLanguage === 'original')}
                    className="spot-logo"
                    onError={() => setSpotlightLogoError(true)}
                  />
                ) : (
                  <h1
                    className="spot-title"
                    data-long={activeSlide.title.length > 26 ? 'true' : 'false'}
                  >
                    {getDisplayTitle(activeSlide, contentPrefs.titleLanguage === 'original')}
                  </h1>
                );
              })()}

              <div className="meta">
                {activeSlide.score !== null && activeSlide.score > 0 && (
                  <span className="spot-meta-frost score">
                    <Star size={13} />
                    <span>{activeSlide.score.toFixed(1)}</span>
                  </span>
                )}
                {activeSlide.year && <span className="spot-meta-frost">{activeSlide.year}</span>}
                {activeSlide.episodeCount > 0 && (
                  <span className="spot-meta-frost">{activeSlide.episodeCount} Episodes</span>
                )}
                {activeSlide.type && <span className="spot-meta-frost">{activeSlide.type}</span>}
                {activeSlide.genres.slice(0, 3).map((g) => (
                  <Link
                    key={g}
                    to={`/anime?genre=${encodeURIComponent(g)}`}
                    className="spot-meta-frost"
                  >
                    {g}
                  </Link>
                ))}
              </div>

              <RichText
                text={activeSlide.synopsis}
                mode="compact"
                collapseBreaks
                as="p"
                className="spot-syn"
              />

              <div className="actions spot-hero-actions">
                <CrystalGlassButton
                  asChild
                  variant="clear"
                  size="lg"
                  transparency={0.18}
                  blur={18}
                  icon={<Play size={18} fill="currentColor" />}
                  iconPosition="start"
                  pull={true}
                  className="spot-hero-play !h-[38px] !px-[18px] !text-[13px] md:!h-[46px] md:!px-6 md:!text-[16px]"
                >
                  <Link to={`/anime/${activeSlide.routeId}?ep=1`}>
                    {t('home.play')}
                  </Link>
                </CrystalGlassButton>
                <LibraryStatusTrigger routeId={activeSlide.routeId} anime={activeSlide} variant="hero" />
                <CrystalGlassButton
                  asChild
                  variant="clear"
                  size="icon"
                  transparency={0.18}
                  blur={18}
                  pull={true}
                  className="spot-hero-circle !w-[38px] !h-[38px] !min-w-[38px] md:!w-[46px] md:!h-[46px] md:!min-w-[46px] !px-0"
                >
                  <Link
                    to={`/anime/${activeSlide.routeId}`}
                    aria-label="Title info & episodes"
                  >
                    <Info size={19} />
                  </Link>
                </CrystalGlassButton>
              </div>
            </div>
          </div>

          <div className="spot-nav">
            <CrystalGlassButton
              type="button"
              variant="clear"
              size="icon"
              transparency={0.18}
              blur={18}
              className="spot-nav-btn !w-[38px] !h-[38px] !min-w-[38px] md:!w-[44px] md:!h-[44px] md:!min-w-[44px] !px-0"
              aria-label="Previous spotlight"
              onClick={prevSlide}
            >
              <ChevronLeft size={21} />
            </CrystalGlassButton>
            <CrystalGlassButton
              type="button"
              variant="clear"
              size="icon"
              transparency={0.18}
              blur={18}
              className="spot-nav-btn !w-[38px] !h-[38px] !min-w-[38px] md:!w-[44px] md:!h-[44px] md:!min-w-[44px] !px-0"
              aria-label="Next spotlight"
              onClick={nextSlide}
            >
              <ChevronRight size={21} />
            </CrystalGlassButton>
          </div>
        </section>
      ) : null}

      {/* Main Content Rails */}
      <div className="rows">
        {/* Continue Watching Rail */}
        {contentPrefs.showContinueWatchingOnHome && library.history.length > 0 && (
          <MediaCarousel
            title={<h2 className="row-h">{t('home.continueWatching')}</h2>}
            viewAllTo="/library?tab=recent"
            viewAllAriaLabel="View all recently watched anime"
          >
            {library.history.map((item) => {
              const allItems = feedData
                ? [...feedData.spotlight, ...feedData.trending, ...feedData.popular, ...feedData.airing]
                : [];
              const anime = allItems.find(
                (a) => a.routeId === item.routeId || a.slug === item.routeId
              );
              if (!anime) return null;
              const pct = item.durationSec > 0 ? Math.min(100, (item.positionSec / item.durationSec) * 100) : 0;
              return (
                <Link
                  key={`${item.routeId}-${item.episode}`}
                  to={`/anime/${anime.routeId}?ep=${item.episode}`}
                  className="cw"
                  style={{ flex: '0 0 288px', width: 288 }}
                >
                  <div className="cw-thumb">
                    {(() => {
                      const rawCwSrc = anime.poster ?? anime.banner ?? '';
                      const cwOpt = getOptimizedThumbProps(rawCwSrc, 480);
                      return (
                        <img
                          src={cwOpt.src}
                          alt={anime.title}
                          width={288}
                          height={162}
                          loading="lazy"
                          decoding="async"
                          onError={(e) => handleOptimizedImageError(e, rawCwSrc)}
                        />
                      );
                    })()}
                    <div className="cw-shade" />
                    <div className="cw-badges-tl">
                      <span className="cw-badge">EP {item.episode}</span>
                      <span className="cw-badge">{item.audioMode.toUpperCase()}</span>
                    </div>
                    <span className="cw-duration">{formatTimeSec(item.positionSec)}</span>
                    <div className="cw-inside">
                      <div className="cw-title">{anime.title}</div>
                      <div className="cw-detail">Continue episode {item.episode}</div>
                    </div>
                    <div className="cw-prog">
                      <i style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </Link>
              );
            })}
          </MediaCarousel>
        )}

        {/* Top Weekly Animes */}
        <MediaCarousel
          title={
            <h2 className="row-h">
              <span>{t('home.top')}</span>
              <span>{t('home.weekly')}</span>
              <span>{t('home.animes')}</span>
            </h2>
          }
          viewAllTo="/anime?sort=popular"
          viewAllAriaLabel="View all popular anime"
        >
          {isLoading ? (
            <RailSkeleton count={6} />
          ) : (
            topAnimes.map((anime) => (
              <AnimeCard key={`top-${anime.routeId}`} anime={anime} variant="rail" />
            ))
          )}
        </MediaCarousel>

        {/* Top Weekly Movies */}
        <MediaCarousel
          title={
            <h2 className="row-h">
              <span>{t('home.top')}</span>
              <span>{t('home.weekly')}</span>
              <span>{t('home.movies')}</span>
            </h2>
          }
          viewAllTo="/anime?format=MOVIE"
          viewAllAriaLabel="View all movies"
        >
          {isLoading ? (
            <RailSkeleton count={6} />
          ) : (
            topMovies.map((anime) => (
              <AnimeCard key={`mov-${anime.routeId}`} anime={anime} variant="rail" />
            ))
          )}
        </MediaCarousel>

        {/* Top [Genre] Animes */}
        <MediaCarousel
          title={
            <h2 className="row-h">
              <span>{t('home.top')}</span>
              <GlassDropdownMenu>
                <GlassDropdownMenuTrigger className="row-inline-trigger !h-9 !px-3.5 !text-[inherit]">
                  <span>{selectedGenre}</span>
                  <ChevronDown size={16} />
                </GlassDropdownMenuTrigger>
                <GlassDropdownMenuContent align="start">
                  {FACETS.genres.slice(0, 18).map((g) => (
                    <GlassDropdownMenuItem
                      key={g.name}
                      onSelect={() => setSelectedGenre(g.name)}
                    >
                      <span className="flex-1">{g.name}</span>
                      {selectedGenre === g.name && <Check size={14} />}
                    </GlassDropdownMenuItem>
                  ))}
                </GlassDropdownMenuContent>
              </GlassDropdownMenu>
              <span>{t('home.animes')}</span>
            </h2>
          }
          viewAllTo={`/anime?genre=${encodeURIComponent(selectedGenre)}`}
          viewAllAriaLabel={`View all ${selectedGenre.toLowerCase()} anime`}
        >
          {isLoading ? (
            <RailSkeleton count={6} />
          ) : (
            topByGenre.map((anime) => (
              <AnimeCard key={`gen-${anime.routeId}`} anime={anime} variant="rail" />
            ))
          )}
        </MediaCarousel>

        {/* New Animes / Movies / OVAs */}
        <MediaCarousel
          title={
            <h2 className="row-h">
              <span>New</span>
              <GlassDropdownMenu>
                <GlassDropdownMenuTrigger className="row-inline-trigger !h-9 !px-3.5 !text-[inherit]">
                  <span>{newFormat}</span>
                  <ChevronDown size={16} />
                </GlassDropdownMenuTrigger>
                <GlassDropdownMenuContent align="start">
                  {(['Animes', 'Movies', 'OVAs'] as const).map((fmt) => (
                    <GlassDropdownMenuItem
                      key={fmt}
                      onSelect={() => setNewFormat(fmt)}
                    >
                      <span className="flex-1">{fmt}</span>
                      {newFormat === fmt && <Check size={14} />}
                    </GlassDropdownMenuItem>
                  ))}
                </GlassDropdownMenuContent>
              </GlassDropdownMenu>
            </h2>
          }
          viewAllTo={newFormat === 'Movies' ? '/anime?sort=newest&format=MOVIE' : '/anime?sort=newest'}
          viewAllAriaLabel={
            newFormat === 'Movies'
              ? 'View all newest movies'
              : newFormat === 'OVAs'
                ? 'View all newest OVAs'
                : 'View all newest anime'
          }
        >
          {isLoading ? (
            <RailSkeleton count={6} />
          ) : (
            newAnimes.map((anime) => (
              <AnimeCard key={`new-${anime.routeId}`} anime={anime} variant="rail" />
            ))
          )}
        </MediaCarousel>

        {/* Most anticipated */}
        {upcomingAnticipated.length > 0 && (
          <MediaCarousel
            title={<h2 className="row-h">Most anticipated</h2>}
            viewAllTo="/anime?status=upcoming"
            viewAllAriaLabel="View all most anticipated anime"
          >
            {upcomingAnticipated.map((anime) => (
              <AnimeCard
                key={`ant-${anime.routeId}`}
                anime={anime}
                variant="rail"
                anticipatedBadge={formatUpcomingCountdown(anime, undefined, timeZone)}
              />
            ))}
          </MediaCarousel>
        )}

        {/* Comments Section */}
        <section className="community-section">
          <div className="row-head">
            <div className="row-head-title">
              <h2 className="row-h">
                <span>{t('home.newest')}</span>
                <span>{t('home.comments')}</span>
              </h2>
            </div>
          </div>

          <div className="home-comments-grid">
            {commentsToShow.map((c) => (
              <article key={c.id} className="home-comment-card">
                <Link to={`/anime/${c.routeId}`} className="home-comment-card__poster">
                  <img
                    src={getOptimizedThumbProps(c.poster, 120).src}
                    alt={c.animeTitle}
                    width={58}
                    height={84}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => handleOptimizedImageError(e, c.poster)}
                  />
                </Link>
                <div className="home-comment-card__body">
                  <div className="home-comment-card__user">
                    <AvatarBadge
                      username={c.username}
                      avatar={c.avatar}
                      color={c.avatarColor}
                      size={20}
                    />
                    <span className="home-comment-card__name">{c.username}</span>
                    {c.isVip && (
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 700,
                          padding: '1px 5px',
                          borderRadius: 4,
                          background: 'rgba(138,196,255,0.18)',
                          color: '#9fd0ff',
                        }}
                      >
                        VIP
                      </span>
                    )}
                    <span className="home-comment-card__time">{c.timeAgo}</span>
                    {c.episode && (
                      <span className="home-comment-card__ep">EP {c.episode}</span>
                    )}
                  </div>
                  <p className="home-comment-card__text">{c.body}</p>
                  {c.mediaUrl && (
                    <img src={c.mediaUrl} alt="" className="home-comment-card__media" loading="lazy" />
                  )}
                  <Link to={`/anime/${c.routeId}`} className="home-comment-card__anime">
                    {c.animeTitle}
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Latest Episodes Grid */}
        <section className="home-latest-feed">
          <div className="row-head">
            <h2 className="row-h">{t('home.latestEpisodes')}</h2>
            <Link to="/latest" className="row-view-all" aria-label="View all latest episodes">
              <span>{t('home.viewAll')}</span>
              <ChevronRight size={15} />
            </Link>
          </div>

          <div className="latest-grid-4">
            {latestEpisodes.map((ep) => (
              <Link
                key={`${ep.routeId}-${ep.episode}`}
                to={`/anime/${ep.routeId}?ep=${ep.episode}`}
                className="cw"
              >
                <div className="cw-thumb">
                  <EpisodeThumbnail
                    src={ep.thumbnail}
                    alt={ep.title}
                    episodeNumber={ep.episode}
                    hideThumbs={!contentPrefs.showEpisodeThumbsOnHome}
                    wrapInPlaceholderDiv
                    fontSize={24}
                  />
                  <div className="cw-shade" />
                  <div className="cw-badges-tl">
                    {ep.hasSub && (
                      <span className="cw-badge">
                        <Captions size={11} />
                        <span>SUB</span>
                      </span>
                    )}
                    {ep.hasDub && (
                      <span className="cw-badge">
                        <Mic size={11} />
                        <span>DUB</span>
                      </span>
                    )}
                  </div>
                  <span className="cw-duration">{ep.duration ?? '24:00'}</span>
                  <div className="cw-inside">
                    <div className="cw-title">{ep.title}</div>
                    <div className="cw-detail">
                      Episode {ep.episode} · {ep.timeAgo}
                    </div>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>

        {/* Upcoming Anime Carousel (replaces Home Today's Schedule; /schedule stays untouched) */}
        <UpcomingCarousel items={upcomingAnticipated} timeZone={timeZone} />
      </div>
    </div>
  );
};
