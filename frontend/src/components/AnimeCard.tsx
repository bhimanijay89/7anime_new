import React, { memo, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Captions, Mic, Star } from 'lucide-react';
import type { AnimeTitle } from '@/src/types/anime';
import { useApp } from '@/src/context/AppContext';
import { getDisplayTitle } from '@/src/data/catalogHelpers';
import { LibraryStatusTrigger } from './LibraryStatusTrigger';
import {
  getOptimizedCoverProps,
  handleOptimizedImageError,
} from '@/src/utils/optimizeImage';
import { getDeterministicMoodRgb } from '@/src/utils/colorExtract';
import { useAnimeClearLogo } from '@/src/utils/logoCache';

import type { UpcomingBadgeInfo } from '@/src/utils/homeSchedule';

interface AnimeCardProps {
  anime: AnimeTitle;
  variant?: 'rail' | 'grid';
  anticipatedBadge?: UpcomingBadgeInfo;
}

const POSTER_FALLBACK_SRC = '/assets/posters/f382e8b3b01044cf55c0.webp';

export const AnimeCard: React.FC<AnimeCardProps> = memo(({ anime, variant = 'rail', anticipatedBadge }) => {
  const { contentPrefs } = useApp();
  const title = getDisplayTitle(anime, contentPrefs.titleLanguage === 'original');
  const primaryGenre = anime.genres[0] ?? anime.type ?? 'Anime';
  const rootClass = variant === 'rail' ? 't10' : 'ac';
  const posterClass = variant === 'rail' ? 't10-poster' : 'ac-poster';
  const fadeClass = variant === 'rail' ? 't10-fade' : 'ac-fade';

  const rawPoster = anime.poster || '';
  const rawCover = anime.cover || '';
  const optimizedCover = getOptimizedCoverProps(rawPoster, rawCover, POSTER_FALLBACK_SRC);
  const hasAniListFallbackSet =
    rawPoster.includes('s4.anilist.co') &&
    rawCover.includes('s4.anilist.co') &&
    !rawPoster.includes('/cover/large/');

  const posterSrcSet =
    optimizedCover.srcSet ||
    (hasAniListFallbackSet && rawCover !== rawPoster ? `${rawPoster} 230w, ${rawCover} 460w` : undefined);

  const handlePosterError = (e: React.SyntheticEvent<HTMLImageElement>) => {
    handleOptimizedImageError(e, rawPoster || rawCover || undefined, POSTER_FALLBACK_SRC);
  };

  const cardMood = getDeterministicMoodRgb(rawPoster || rawCover || anime.routeId);
  const resolvedClearLogo = useAnimeClearLogo(
    Number(anime.anilistId ?? anime.id),
    anime.logo
  );
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
  }, [resolvedClearLogo]);

  const showClearLogo = Boolean(resolvedClearLogo && !logoFailed);

  return (
    <article className={rootClass}>
      <div
        className={posterClass}
        style={{ ['--card-mood' as string]: cardMood }}
      >
        <Link to={`/anime/${anime.routeId}`} className="poster-clip" aria-label={title}>
          <img
            src={optimizedCover.src || POSTER_FALLBACK_SRC}
            srcSet={posterSrcSet}
            sizes={posterSrcSet ? optimizedCover.sizes : undefined}
            alt={title}
            width={230}
            height={345}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={handlePosterError}
          />
          <div className={fadeClass} />
          {anticipatedBadge && (
            <div className="cov-anticipated">
              <span className="cov-anticipated__date">{anticipatedBadge.dateLabel}</span>
              <span className="cov-anticipated__countdown">{anticipatedBadge.countdownLabel}</span>
            </div>
          )}
          <div className="cov-cap">
            {showClearLogo ? (
              <img
                src={resolvedClearLogo!}
                alt={title}
                className="cov-clearlogo"
                loading="lazy"
                decoding="async"
                onError={() => setLogoFailed(true)}
              />
            ) : (
              <span className="cov-title-clip">
                <span className="cov-title">{title}</span>
              </span>
            )}
            <div className="cov-meta">
              <span className="cov-genre">{primaryGenre}</span>
              {!anticipatedBadge && (anime.subCount > 0 || anime.dubCount > 0) && (
                <span className="cov-language">
                  {anime.subCount > 0 && (
                    <span className="cov-language-pair" title={`${anime.subCount} Subbed`}>
                      <span className="cov-language-icon">
                        <Captions size={11} strokeWidth={2.2} />
                      </span>
                      <span className="cov-language-n">{anime.subCount}</span>
                    </span>
                  )}
                  {anime.dubCount > 0 && (
                    <span className="cov-language-pair" title={`${anime.dubCount} Dubbed`}>
                      <span className="cov-language-icon">
                        <Mic size={11} strokeWidth={2.2} />
                      </span>
                      <span className="cov-language-n">{anime.dubCount}</span>
                    </span>
                  )}
                </span>
              )}
              {!anticipatedBadge && anime.score !== null && anime.score > 0 && (
                <span className="cov-score">
                  <Star size={10} />
                  <span>{anime.score.toFixed(1)}</span>
                </span>
              )}
            </div>
          </div>
        </Link>
        <LibraryStatusTrigger routeId={anime.routeId} anime={anime} variant="card" />
      </div>
    </article>
  );
});
AnimeCard.displayName = 'AnimeCard';
