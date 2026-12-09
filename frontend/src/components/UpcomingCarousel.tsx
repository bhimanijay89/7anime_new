import React, { memo, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Calendar,
  Captions,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Mic,
  Sparkles,
} from 'lucide-react';
import type { AnimeTitle } from '@/src/types/anime';
import { useApp } from '@/src/context/AppContext';
import { getDisplayTitle } from '@/src/data/catalogHelpers';
import { formatUpcomingCountdown } from '@/src/utils/homeSchedule';
import { useDominantColor } from '@/src/utils/colorExtract';
import { useAnimeClearLogo } from '@/src/utils/logoCache';
import {
  getOptimizedBannerProps,
  getOptimizedCoverProps,
  getOptimizedThumbProps,
  handleOptimizedImageError,
} from '@/src/utils/optimizeImage';
import { RichText } from './RichText';
import { LibraryStatusTrigger } from './LibraryStatusTrigger';
import { GlassButton } from './liquid-glass';

interface UpcomingCarouselProps {
  items: AnimeTitle[];
  timeZone?: string;
}

export const UpcomingCarousel: React.FC<UpcomingCarouselProps> = memo(({ items, timeZone }) => {
  const { contentPrefs, t } = useApp();
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const safeItems = items.slice(0, 12);

  useEffect(() => {
    if (activeIdx >= safeItems.length && safeItems.length > 0) {
      setActiveIdx(0);
    }
  }, [activeIdx, safeItems.length]);

  useEffect(() => {
    if (paused || safeItems.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % safeItems.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [paused, safeItems.length]);

  const active = safeItems[activeIdx];
  const rawArt = active ? active.banner || active.poster : '';
  const upcomingMood = useDominantColor(rawArt, Boolean(active));
  const resolvedClearLogo = useAnimeClearLogo(
    active ? Number(active.anilistId ?? active.id) : undefined,
    active?.logo
  );

  useEffect(() => {
    setLogoFailed(false);
  }, [active?.routeId, resolvedClearLogo]);

  const goPrev = useCallback(
    () =>
      setActiveIdx((prev) =>
        safeItems.length > 0 ? (prev - 1 + safeItems.length) % safeItems.length : 0
      ),
    [safeItems.length]
  );
  const goNext = useCallback(
    () => setActiveIdx((prev) => (safeItems.length > 0 ? (prev + 1) % safeItems.length : 0)),
    [safeItems.length]
  );

  if (safeItems.length === 0 || !active) {
    return null;
  }

  const queueItems = [0, 1, 2]
    .map((offset) => {
      const idx = (activeIdx + offset) % safeItems.length;
      return { idx, anime: safeItems[idx] };
    })
    .filter((entry, idx, arr) => arr.findIndex((x) => x.idx === entry.idx) === idx);

  const activeBadge = formatUpcomingCountdown(active, undefined, timeZone);
  const activeTitle = getDisplayTitle(active, contentPrefs.titleLanguage === 'original');
  const activePosterOpt = getOptimizedCoverProps(active.poster, active.cover || active.poster);
  const activeBgOpt = getOptimizedBannerProps(active.banner || active.poster);
  const showClearLogo = Boolean(resolvedClearLogo && !logoFailed);

  return (
    <section
      className="lg-upcoming"
      aria-label="Upcoming Anime"
      style={{ ['--upcoming-mood' as string]: upcomingMood }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="lg-upcoming__head">
        <div className="row-head-title">
          <h2 className="row-h">
            <Sparkles size={20} style={{ color: 'rgb(var(--c-accent, 178 156 224))' }} />
            <span>Upcoming Anime</span>
          </h2>
        </div>

        <div className="lg-upcoming__controls">
          <Link to="/anime?status=upcoming" className="row-view-all" aria-label="View all upcoming anime">
            <span>{t('home.viewAll')}</span>
            <ChevronRight size={15} />
          </Link>
          {safeItems.length > 1 && (
            <>
              <button
                type="button"
                className="lg-upcoming__arrow"
                aria-label="Previous upcoming anime"
                onClick={goPrev}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="lg-upcoming__arrow"
                aria-label="Next upcoming anime"
                onClick={goNext}
              >
                <ChevronRight size={18} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="lg-upcoming__stage">
        <article key={active.routeId} className="lg-upcoming__featured">
          <img
            src={activeBgOpt.src}
            srcSet={activeBgOpt.srcSet}
            sizes={activeBgOpt.srcSet ? activeBgOpt.sizes : undefined}
            alt=""
            className="lg-upcoming__bg"
            loading="lazy"
            decoding="async"
            onError={(e) => handleOptimizedImageError(e, active.banner || active.poster)}
          />
          <div className="lg-upcoming__grade" aria-hidden="true" />

          <Link to={`/anime/${active.routeId}`} className="lg-upcoming__poster-wrap">
            <img
              src={activePosterOpt.src}
              srcSet={activePosterOpt.srcSet}
              sizes={activePosterOpt.srcSet ? activePosterOpt.sizes : undefined}
              alt={activeTitle}
              width={200}
              height={300}
              loading="lazy"
              decoding="async"
              onError={(e) => handleOptimizedImageError(e, active.poster)}
            />
          </Link>

          <div className="lg-upcoming__copy">
            <div className="lg-upcoming__pills">
              <span className="lg-upcoming__pill lg-upcoming__pill--accent">
                <Calendar size={12} />
                <span>{activeBadge.dateLabel}</span>
              </span>
              <span className="lg-upcoming__pill">
                <Clock size={12} />
                <span>{activeBadge.countdownLabel}</span>
              </span>
              <span className="lg-upcoming__pill">
                <Captions size={12} />
                <span>SUB</span>
              </span>
              {active.dubCount > 0 && (
                <span className="lg-upcoming__pill">
                  <Mic size={12} />
                  <span>DUB</span>
                </span>
              )}
              {active.type && <span className="lg-upcoming__pill">{active.type}</span>}
            </div>

            <Link to={`/anime/${active.routeId}`} className="lg-upcoming__brand-link">
              {showClearLogo ? (
                <img
                  src={resolvedClearLogo!}
                  alt={activeTitle}
                  className="lg-upcoming__clearlogo"
                  loading="lazy"
                  decoding="async"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <h3 className="lg-upcoming__title">{activeTitle}</h3>
              )}
            </Link>

            {active.synopsis && (
              <RichText
                text={active.synopsis}
                mode="compact"
                collapseBreaks
                as="p"
                className="lg-upcoming__syn"
              />
            )}

            <div className="lg-upcoming__cta-row">
              <GlassButton
                asChild
                material="clear"
                size="md"
                tint={0.15}
                icon={<Info size={16} />}
                iconPosition="start"
                pull={true}
                className="lg-upcoming__cta"
              >
                <Link to={`/anime/${active.routeId}`}>
                  <span>Details</span>
                </Link>
              </GlassButton>
              <LibraryStatusTrigger routeId={active.routeId} anime={active} variant="hero" />
            </div>
          </div>
        </article>

        <div className="lg-upcoming__thumbs" role="tablist" aria-label="Up next">
          {queueItems.map(({ idx, anime }) => {
            const badge = formatUpcomingCountdown(anime, undefined, timeZone);
            const title = getDisplayTitle(anime, contentPrefs.titleLanguage === 'original');
            const thumbOpt = getOptimizedThumbProps(anime.poster, 140);
            const isActive = idx === activeIdx;
            return (
              <button
                key={anime.routeId}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`lg-upcoming__thumb-btn${isActive ? ' is-active' : ''}`}
                onClick={() => setActiveIdx(idx)}
              >
                <img
                  src={thumbOpt.src}
                  alt=""
                  width={52}
                  height={74}
                  className="lg-upcoming__thumb-img"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => handleOptimizedImageError(e, anime.poster)}
                />
                <div className="lg-upcoming__thumb-meta">
                  <div className="lg-upcoming__thumb-title">{title}</div>
                  <div className="lg-upcoming__thumb-sub">
                    {badge.dateLabel} · {badge.countdownLabel}
                  </div>
                </div>
                {isActive && !paused && safeItems.length > 1 && (
                  <span key={`prog-${activeIdx}`} className="lg-upcoming__thumb-progress" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {safeItems.length > 1 && (
        <div className="lg-upcoming__dots" aria-label="Carousel pagination">
          {safeItems.map((item, idx) => (
            <button
              key={item.routeId}
              type="button"
              className={`lg-upcoming__dot${idx === activeIdx ? ' is-active' : ''}`}
              aria-label={`Show upcoming anime ${idx + 1}`}
              onClick={() => setActiveIdx(idx)}
            />
          ))}
        </div>
      )}
    </section>
  );
});
UpcomingCarousel.displayName = 'UpcomingCarousel';
