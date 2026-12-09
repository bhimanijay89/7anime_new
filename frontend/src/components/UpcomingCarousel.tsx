import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Sparkles,
} from 'lucide-react';
import type { AnimeTitle } from '@/src/types/anime';
import { useApp } from '@/src/context/AppContext';
import { getDisplayTitle } from '@/src/data/catalogHelpers';
import { formatUpcomingCountdown } from '@/src/utils/homeSchedule';
import { getDeterministicMoodRgb } from '@/src/utils/colorExtract';
import { useAnimeClearLogo } from '@/src/utils/logoCache';
import { apiClient } from '@/src/services/apiClient';
import {
  getOptimizedBannerProps,
  handleOptimizedImageError,
} from '@/src/utils/optimizeImage';
import { RichText } from './RichText';
import { LibraryStatusTrigger } from './LibraryStatusTrigger';
import { CrystalGlassButton } from './liquid-glass';

interface UpcomingCarouselProps {
  items: AnimeTitle[];
  timeZone?: string;
}

export const UpcomingCarousel: React.FC<UpcomingCarouselProps> = memo(({ items, timeZone }) => {
  const { contentPrefs, user, queueAuthAction, showToast, t } = useApp();
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [subscribedIds, setSubscribedIds] = useState<number[]>(() =>
    apiClient.getLocalSubscribedAlertIds()
  );
  const touchStartXRef = useRef<number | null>(null);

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
  const rawArt = active ? active.banner || active.poster || active.cover || '' : '';
  const upcomingMood = getDeterministicMoodRgb(rawArt || active?.routeId || 'upcoming');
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

  const activeBadge = formatUpcomingCountdown(active, undefined, timeZone);
  const activeTitle = getDisplayTitle(active, contentPrefs.titleLanguage === 'original');
  const activeBgOpt = getOptimizedBannerProps(rawArt);
  const showClearLogo = Boolean(resolvedClearLogo && !logoFailed);
  const targetAnilistId = Number(active.anilistId ?? active.id);
  const isNotifying = Number.isFinite(targetAnilistId) && subscribedIds.includes(targetAnilistId);
  const compactGenres = Array.isArray(active.genres) ? active.genres.slice(0, 2) : [];

  const handleToggleNotify = () => {
    const next = !isNotifying;
    if (!user || !apiClient.isAuthenticated()) {
      queueAuthAction(
        {
          type: 'toggle_alert',
          anilistId: targetAnilistId,
          animeTitle: activeTitle,
          routeId: active.routeId,
          posterUrl: active.poster,
          enabled: next,
        },
        'Please sign in to enable upcoming anime notifications.'
      );
      return;
    }
    setSubscribedIds((prev) =>
      next
        ? Array.from(new Set([...prev, targetAnilistId]))
        : prev.filter((id) => id !== targetAnilistId)
    );
    void apiClient.setAnimeAlertSubscribed({
      anilistId: targetAnilistId,
      animeTitle: activeTitle,
      routeId: active.routeId,
      posterUrl: active.poster,
      enabled: next,
    });
    showToast(next ? 'Release reminder enabled' : 'Release reminder disabled');
  };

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

        <Link to="/anime?status=upcoming" className="row-view-all" aria-label="View all upcoming anime">
          <span>{t('home.viewAll')}</span>
          <ChevronRight size={15} />
        </Link>
      </div>

      <article
        key={active.routeId}
        className="lg-upcoming__featured"
        onTouchStart={(e) => {
          touchStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = touchStartXRef.current;
          touchStartXRef.current = null;
          if (startX === null || safeItems.length <= 1) return;
          const endX = e.changedTouches[0]?.clientX ?? startX;
          const deltaX = endX - startX;
          if (Math.abs(deltaX) >= 40) {
            if (deltaX < 0) goNext();
            else goPrev();
          }
        }}
      >
        <img
          src={activeBgOpt.src}
          srcSet={activeBgOpt.srcSet}
          sizes={activeBgOpt.srcSet ? activeBgOpt.sizes : undefined}
          alt=""
          className="lg-upcoming__bg"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={(e) => handleOptimizedImageError(e, rawArt)}
        />
        <div className="lg-upcoming__grade" aria-hidden="true" />

        <div className="lg-upcoming__copy">
          <div className="lg-upcoming__pills">
            <span className="lg-upcoming__pill lg-upcoming__pill--accent">
              <Calendar size={12} />
              <span>UPCOMING · {activeBadge.dateLabel}</span>
            </span>
            <span className="lg-upcoming__pill">
              <Clock size={12} />
              <span>{activeBadge.countdownLabel}</span>
            </span>
            {active.type && <span className="lg-upcoming__pill">{active.type}</span>}
            {active.episodeCount > 0 && (
              <span className="lg-upcoming__pill lg-upcoming__pill--hide-xs">
                {active.episodeCount} eps
              </span>
            )}
            {compactGenres.map((genre) => (
              <span key={genre} className="lg-upcoming__pill lg-upcoming__pill--hide-xs">
                {genre}
              </span>
            ))}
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
            <CrystalGlassButton
              asChild
              variant="clear"
              size="md"
              transparency={0.18}
              blur={18}
              icon={<Info size={15} />}
              iconPosition="start"
              pull={true}
              className="lg-upcoming__cta !h-10 !px-5"
            >
              <Link to={`/anime/${active.routeId}`}>
                <span>Details</span>
              </Link>
            </CrystalGlassButton>

            <CrystalGlassButton
              type="button"
              variant="clear"
              size="md"
              transparency={0.18}
              blur={18}
              icon={<Bell size={15} />}
              iconPosition="start"
              pull={true}
              aria-pressed={isNotifying}
              className={`lg-upcoming__cta lg-upcoming__notify !h-10 !px-4${isNotifying ? ' is-active' : ''}`}
              onClick={handleToggleNotify}
            >
              <span>{isNotifying ? 'Notifying' : 'Notify Me'}</span>
            </CrystalGlassButton>

            <LibraryStatusTrigger
              routeId={active.routeId}
              anime={active}
              variant="hero"
              className="lg-upcoming__watchlist-btn"
            />
          </div>
        </div>

        {safeItems.length > 1 && (
          <div className="lg-upcoming__spotlight-nav">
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

            <div className="lg-upcoming__nav-arrows">
              <CrystalGlassButton
                type="button"
                variant="clear"
                size="icon"
                transparency={0.18}
                blur={18}
                className="lg-upcoming__arrow !w-[38px] !h-[38px] !min-w-[38px] !px-0"
                aria-label="Previous upcoming anime"
                onClick={goPrev}
              >
                <ChevronLeft size={18} />
              </CrystalGlassButton>
              <CrystalGlassButton
                type="button"
                variant="clear"
                size="icon"
                transparency={0.18}
                blur={18}
                className="lg-upcoming__arrow !w-[38px] !h-[38px] !min-w-[38px] !px-0"
                aria-label="Next upcoming anime"
                onClick={goNext}
              >
                <ChevronRight size={18} />
              </CrystalGlassButton>
            </div>
          </div>
        )}

        {!paused && safeItems.length > 1 && (
          <span key={`prog-${activeIdx}`} className="lg-upcoming__thumb-progress" aria-hidden="true" />
        )}
      </article>
    </section>
  );
});
UpcomingCarousel.displayName = 'UpcomingCarousel';
