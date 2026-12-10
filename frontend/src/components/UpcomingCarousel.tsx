import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Sparkles,
} from 'lucide-react';
import type { AnimeTitle } from '@/src/types/anime';
import { useApp } from '@/src/context/AppContext';
import { getDisplayTitle } from '@/src/data/catalogHelpers';
import { formatUpcomingCountdown } from '@/src/utils/homeSchedule';
import { getDeterministicMoodRgb } from '@/src/utils/colorExtract';
import { useAnimeClearLogo } from '@/src/utils/logoCache';
import {
  buildBannerFallbackChain,
  buildPosterFallbackChain,
} from '@/src/utils/optimizeImage';
import { ResilientImage } from './ResilientImage';
import { RichText } from './RichText';
import { CrystalGlassButton } from './liquid-glass';

interface UpcomingCarouselProps {
  items: AnimeTitle[];
  timeZone?: string;
}

export const UpcomingCarousel: React.FC<UpcomingCarouselProps> = memo(({ items, timeZone }) => {
  const { contentPrefs, t } = useApp();
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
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
  const bgCandidates = buildBannerFallbackChain({
    bannerImage: active.banner,
    coverImageExtraLarge: active.coverImageExtraLarge,
    coverImageLarge: active.coverImageLarge,
    coverImage: active.cover,
    poster: active.poster,
  });
  const posterCandidates = buildPosterFallbackChain({
    coverImageExtraLarge: active.coverImageExtraLarge,
    coverImageLarge: active.coverImageLarge,
    coverImage: active.cover,
    poster: active.poster,
    bannerImage: active.banner,
  });
  const showClearLogo = Boolean(resolvedClearLogo && !logoFailed);
  const compactGenres = Array.isArray(active.genres) ? active.genres.slice(0, 3) : [];
  const slideCounter = String(activeIdx + 1).padStart(2, '0');
  const releaseYearLabel =
    active.year && Number(active.year) > 0 ? String(active.year) : activeBadge.dateLabel;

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
        <ResilientImage
          candidates={bgCandidates}
          alt=""
          className="lg-upcoming__bg"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />
        <div className="lg-upcoming__grade" aria-hidden="true" />

        <div className="lg-upcoming__copy">
          <div className="lg-upcoming__body">
            <div className="lg-upcoming__eyebrow">
              <span className="lg-upcoming__eyebrow-rule" aria-hidden="true" />
              <span>UPCOMING ANIME</span>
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

            <div className="lg-upcoming__pills">
              <span className="lg-upcoming__pill lg-upcoming__pill--primary">
                {active.type || 'TV'}
              </span>
              <span className="lg-upcoming__pill lg-upcoming__pill--primary">
                {releaseYearLabel}
              </span>
              <span className="lg-upcoming__pill lg-upcoming__pill--primary lg-upcoming__pill--status">
                Coming Soon
              </span>
              {compactGenres.map((genre) => (
                <span key={genre} className="lg-upcoming__pill lg-upcoming__pill--genre">
                  {genre}
                </span>
              ))}
            </div>

            {active.synopsis && (
              <RichText
                text={active.synopsis}
                mode="compact"
                collapseBreaks
                as="p"
                className="lg-upcoming__syn"
              />
            )}

            <p className="lg-upcoming__caption">Coming soon to 7anime</p>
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
        </div>

        <div className="lg-upcoming__right">
          <span className="lg-upcoming__counter" aria-label={`Slide ${slideCounter} of ${safeItems.length}`}>
            {slideCounter}
          </span>

          <Link
            to={`/anime/${active.routeId}`}
            className="lg-upcoming__poster-wrap"
            aria-label={activeTitle}
          >
            <ResilientImage
              candidates={posterCandidates}
              alt={activeTitle}
              className="lg-upcoming__poster"
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
            />
            <span className="lg-upcoming__poster-badge">UPCOMING</span>
          </Link>

          {safeItems.length > 1 && (
            <div className="lg-upcoming__nav-arrows">
              <CrystalGlassButton
                type="button"
                variant="clear"
                size="icon"
                transparency={0.18}
                blur={18}
                className="lg-upcoming__arrow !px-0"
                aria-label="Previous upcoming anime"
                onClick={goPrev}
              >
                <ChevronLeft size={17} />
              </CrystalGlassButton>
              <CrystalGlassButton
                type="button"
                variant="clear"
                size="icon"
                transparency={0.18}
                blur={18}
                className="lg-upcoming__arrow !px-0"
                aria-label="Next upcoming anime"
                onClick={goNext}
              >
                <ChevronRight size={17} />
              </CrystalGlassButton>
            </div>
          )}
        </div>

        {!paused && safeItems.length > 1 && (
          <span key={`prog-${activeIdx}`} className="lg-upcoming__thumb-progress" aria-hidden="true" />
        )}
      </article>
    </section>
  );
});
UpcomingCarousel.displayName = 'UpcomingCarousel';
