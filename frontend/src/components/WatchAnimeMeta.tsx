import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  Captions,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Mic,
  Play,
  Star,
  ThumbsUp,
  Tv,
  X,
} from 'lucide-react';
import type { AnimeTitle } from '@/src/types/anime';
import type { WatchOrderItem } from '@/src/utils/watchRelations';
import { useApp } from '@/src/context/AppContext';
import { apiClient } from '@/src/services/apiClient';
import { useAnimeCommunity } from '@/src/hooks/useAnimeCommunity';
import { LibraryStatusTrigger } from './LibraryStatusTrigger';
import { RichText } from './RichText';
import { toPlainText } from '@/src/utils/contentSanitizer';
import {
  getOptimizedThumbProps,
  handleOptimizedImageError,
} from '@/src/utils/optimizeImage';
import { CrystalGlassButton } from './liquid-glass';
import { triggerLiquidShockwave } from './liquid-glass/ShockwaveEffect';

interface WatchAnimeMetaProps {
  anime: AnimeTitle;
  watchOrder: WatchOrderItem[];
}

export const WatchAnimeMeta: React.FC<WatchAnimeMetaProps> = ({ anime, watchOrder }) => {
  const navigate = useNavigate();
  const { createWatchRoom, user, queueAuthAction, showToast } = useApp();

  const [notifyOn, setNotifyOn] = useState(() => apiClient.isAnimeAlertSubscribed(anime.anilistId ?? anime.id));
  useEffect(() => {
    const targetId = Number(anime.anilistId ?? anime.id);
    setNotifyOn(apiClient.isAnimeAlertSubscribed(targetId));
    const onAlertSynced = (evt: Event) => {
      const detail = (evt as CustomEvent<{ anilistId?: number; enabled?: boolean } | undefined>).detail;
      if (detail && detail.anilistId === targetId) {
        setNotifyOn(Boolean(detail.enabled));
      }
    };
    window.addEventListener('7anime:alert-synced', onAlertSynced);
    return () => window.removeEventListener('7anime:alert-synced', onAlertSynced);
  }, [anime.anilistId, anime.id]);
  const [synExpanded, setSynExpanded] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const shelfRef = useRef<HTMLDivElement | null>(null);

  const {
    community,
    liking: isLiking,
    likeDiagnostic,
    toggleLike,
  } = useAnimeCommunity(
    anime.anilistId ?? anime.id,
    anime.malId,
    anime.routeId
  );

  useEffect(() => {
    if (!trailerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTrailerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [trailerOpen]);

  const userLiked = community?.likes.userLiked ?? false;
  const likesCount = community?.likes.likeCount ?? 0;

  const seasonFormatted = anime.season
    ? `${anime.season.charAt(0).toUpperCase() + anime.season.slice(1).toLowerCase()} ${anime.year || ''}`.trim()
    : (anime.year ? String(anime.year) : 'Recent');

  const genres = anime.genres || [];
  const secondaryTags = (anime.tags || []).filter((t) => !genres.includes(t)).slice(0, 10);

  const handleStartWatchTogether = () => {
    const room = createWatchRoom({
      name: `${anime.title} watch party`,
      routeId: anime.routeId,
      hostName: user?.username ?? 'Host',
      isPublic: true,
    });
    navigate(`/watch-together/${room.code}`);
  };

  const scrollShelf = (dir: -1 | 1) => {
    shelfRef.current?.scrollBy({ left: dir * 300, behavior: 'smooth' });
  };

  return (
    <article className="ytw-ab" aria-label={`Details for ${anime.title}`}>
      {/* SECTION A: ANIME HEADER */}
      <div className="ytw-ab-header-card">
        <div className="ytw-ab-header-grid">
          {/* Poster */}
          <Link to={`/anime/${anime.routeId}`} className="ytw-ab-poster-wrap" aria-label={`View ${anime.title} details`}>
            <img
              src={getOptimizedThumbProps(anime.poster, 320).src}
              alt={anime.title}
              width={230}
              height={345}
              decoding="async"
              className="ytw-ab-poster-img"
              onError={(e) => handleOptimizedImageError(e, anime.poster)}
            />
            {anime.score !== null && (
              <span className="ytw-ab-poster-score">
                <Star size={11} fill="#ffd35a" color="#ffd35a" />
                <span>{anime.score.toFixed(1)}</span>
              </span>
            )}
          </Link>

          {/* Title & Key Badges */}
          <div className="ytw-ab-header-main">
            <div>
              <Link to={`/anime/${anime.routeId}`} className="ytw-ab-title">
                {anime.title}
              </Link>
              {anime.native && <div className="ytw-ab-native">{anime.native}</div>}
            </div>

            {/* Quick Badge Chips */}
            <div className="ytw-ab-badge-row">
              <span className="ytw-ab-meta-pill ytw-ab-meta-pill--accent">
                {anime.status.toLowerCase().includes('finish') ? 'Finished' : 'Airing'}
              </span>
              <span className="ytw-ab-meta-pill">{anime.type || 'TV'}</span>
              <span className="ytw-ab-meta-pill">{seasonFormatted}</span>
              {anime.rating && <span className="ytw-ab-meta-pill">{anime.rating}</span>}
            </div>

            {/* Action Buttons Row */}
            <div className="ytw-ab-actions">
              <LibraryStatusTrigger
                routeId={anime.routeId}
                anime={anime}
                variant="inline"
                label="Add to library"
                className="ytw-ab-lib-pill"
              />

              <CrystalGlassButton
                type="button"
                variant="clear"
                transparency={0.16}
                blur={18}
                className="ytw-ab-action-pill"
                onClick={handleStartWatchTogether}
                title="Start a synchronized watch party"
              >
                <Tv size={14} />
                <span>Watch together</span>
              </CrystalGlassButton>

              <CrystalGlassButton
                type="button"
                variant="clear"
                size="icon"
                transparency={0.16}
                blur={18}
                className={`ytw-ab-icon-btn${notifyOn ? ' is-alert-active' : ''}`}
                aria-pressed={notifyOn}
                aria-label="Episode alerts"
                title={notifyOn ? 'Alerts enabled' : 'Notify on new episodes'}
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
                      'Please sign in to enable episode alerts.'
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
                  showToast(next ? 'Episode alerts enabled' : 'Episode alerts turned off');
                }}
              >
                <Bell size={15} />
              </CrystalGlassButton>

              <CrystalGlassButton
                type="button"
                variant="clear"
                transparency={0.16}
                blur={18}
                className={`ytw-ab-vote-btn${userLiked ? ' is-liked-active' : ''}`}
                aria-pressed={userLiked}
                aria-busy={isLiking}
                disabled={isLiking}
                onClick={() => {
                  void toggleLike();
                }}
                title={likeDiagnostic || (userLiked ? 'Remove 7Anime like' : 'Like on 7Anime')}
              >
                <ThumbsUp size={14} fill={userLiked ? 'currentColor' : 'none'} />
                <span>{isLiking ? '...' : likesCount.toLocaleString()}</span>
              </CrystalGlassButton>

              <CrystalGlassButton
                type="button"
                variant="clear"
                transparency={0.16}
                blur={18}
                className="ytw-ab-action-pill"
                onClick={() => setTrailerOpen(true)}
                title="Watch trailer"
              >
                <Play size={13} fill="currentColor" />
                <span>Trailer</span>
              </CrystalGlassButton>
            </div>

            {likeDiagnostic && (
              <p className="ytw-ab-diagnostic" role="status">
                {likeDiagnostic}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* SECTION B: QUICK INFORMATION TILES */}
      <section className="ytw-ab-quick-info" aria-label="Quick anime details">
        <div className="ytw-ab-tile">
          <span className="ytw-ab-tile__label">Season</span>
          <Link
            to={`/anime?season=${encodeURIComponent((anime.season ?? 'fall').toLowerCase())}`}
            className="ytw-ab-tile__val ytw-ab-tile__link"
          >
            {seasonFormatted}
          </Link>
        </div>

        <div className="ytw-ab-tile">
          <span className="ytw-ab-tile__label">Status</span>
          <Link
            to={`/anime?status=${encodeURIComponent(anime.status.toUpperCase())}`}
            className="ytw-ab-tile__val ytw-ab-tile__link"
          >
            {anime.status.toLowerCase().includes('finish') ? 'Finished Airing' : 'Currently Airing'}
          </Link>
        </div>

        <div className="ytw-ab-tile">
          <span className="ytw-ab-tile__label">Studio</span>
          <span className="ytw-ab-tile__val">
            {anime.studios && anime.studios.length > 0 ? (
              <Link
                to={`/anime?studio=${encodeURIComponent(anime.studios[0])}`}
                className="ytw-ab-tile__link"
              >
                {anime.studios.join(', ')}
              </Link>
            ) : (
              'Independent'
            )}
          </span>
        </div>

        <div className="ytw-ab-tile">
          <span className="ytw-ab-tile__label">Format</span>
          <span className="ytw-ab-tile__val">{anime.type || 'TV Series'}</span>
        </div>

        <div className="ytw-ab-tile">
          <span className="ytw-ab-tile__label">Episodes</span>
          <span className="ytw-ab-tile__val">
            {anime.episodeCount ? `${anime.episodeCount} eps` : '12+ eps'}
            {anime.duration ? ` · ${anime.duration}` : ''}
          </span>
        </div>

        <div className="ytw-ab-tile">
          <span className="ytw-ab-tile__label">Rating</span>
          <span className="ytw-ab-tile__val">{anime.rating || 'PG-13 (Teens)'}</span>
        </div>

        <div className="ytw-ab-tile">
          <span className="ytw-ab-tile__label">Likes</span>
          <span className="ytw-ab-tile__val">{likesCount.toLocaleString()}</span>
        </div>
      </section>

      {/* SECTION C: SYNOPSIS */}
      <section className="ytw-ab-synopsis-section" aria-label="Synopsis">
        <h4 className="ytw-ab-subhead">Synopsis</h4>
        <RichText
          text={anime.synopsis}
          fallback="No description available for this series."
          mode={synExpanded ? 'blocks' : 'compact'}
          collapseBreaks={!synExpanded}
          as={synExpanded ? 'div' : 'p'}
          className={`ytw-ab-synopsis-text ${synExpanded ? 'is-expanded' : ''}`}
        />
        {toPlainText(anime.synopsis, true).length > 240 && (
          <button
            type="button"
            className="ytw-ab-expand-btn"
            onClick={() => setSynExpanded((p) => !p)}
            aria-expanded={synExpanded}
          >
            <span>{synExpanded ? 'Show less' : 'Show more'}</span>
            {synExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        )}
      </section>

      {/* SECTION D: GENRES & TAGS */}
      <section className="ytw-ab-genres-section" aria-label="Genres and tags">
        <h4 className="ytw-ab-subhead">Genres &amp; Themes</h4>
        <div className="ytw-ab-chips-wrap">
          {genres.map((genre) => (
            <Link
              key={genre}
              to={`/anime?genre=${encodeURIComponent(genre)}`}
              className="ytw-ab-genre-chip"
            >
              <span>{genre}</span>
            </Link>
          ))}
          {secondaryTags.map((tag) => (
            <Link
              key={tag}
              to={`/anime?genre=${encodeURIComponent(tag)}`}
              className="ytw-ab-tag-chip"
            >
              <span>#{tag}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* SECTION E: EXTERNAL LINKS & TRACKERS */}
      <section className="ytw-ab-trackers-section" aria-label="External links">
        <h4 className="ytw-ab-subhead">External Trackers</h4>
        <div className="ytw-ab-ext-links">
          <button
            type="button"
            className="ytw-ab-tracker-pill"
            onClick={() => setTrailerOpen(true)}
          >
            <Play size={13} fill="currentColor" />
            <span>Official Trailer</span>
          </button>
        </div>
      </section>

      {/* SECTION F: WATCH ORDER SHELF */}
      {watchOrder.length > 0 && (
        <section className="ytw-ab-watchorder-section" aria-label="Watch order chronology">
          <div className="ytw-order-head">
            <h4 className="ytw-order-title">Watch Order</h4>
            {watchOrder.length > 3 && (
              <div className="ytw-order-arrows">
                <CrystalGlassButton
                  type="button"
                  variant="clear"
                  size="icon"
                  transparency={0.16}
                  blur={18}
                  className="ytw-ab-icon-btn"
                  aria-label="Scroll watch order left"
                  onClick={() => scrollShelf(-1)}
                >
                  <ChevronLeft size={15} />
                </CrystalGlassButton>
                <CrystalGlassButton
                  type="button"
                  variant="clear"
                  size="icon"
                  transparency={0.16}
                  blur={18}
                  className="ytw-ab-icon-btn"
                  aria-label="Scroll watch order right"
                  onClick={() => scrollShelf(1)}
                >
                  <ChevronRight size={15} />
                </CrystalGlassButton>
              </div>
            )}
          </div>

          <div ref={shelfRef} className="ytw-order-shelf">
            {watchOrder.map((entry) => (
              <Link
                key={entry.anime.routeId}
                to={`/anime/${entry.anime.routeId}/1`}
                className={`ytw-order-card ${entry.isCurrent ? 'is-current' : ''}`}
              >
                <img
                  src={getOptimizedThumbProps(entry.anime.poster, 240).src}
                  alt={entry.anime.title}
                  width={160}
                  height={226}
                  loading="lazy"
                  decoding="async"
                  onError={(e) => handleOptimizedImageError(e, entry.anime.poster)}
                />
                <div className="ytw-order-card__scrim" />

                <div className="ytw-order-card__badges">
                  <span className={`ytw-order-pill ${entry.isCurrent ? 'is-here' : ''}`}>
                    {entry.badgeTopLeft}
                  </span>
                  {entry.badgeOptional && (
                    <span className="ytw-order-pill">{entry.badgeOptional}</span>
                  )}
                </div>

                <div className="ytw-order-card__foot">
                  <div className="ytw-order-card__name">{entry.anime.title}</div>
                  <div className="ytw-order-card__meta">
                    {entry.anime.genres[0] && <span>{entry.anime.genres[0]}</span>}
                    <span className="ytw-order-card__counts">
                      <Captions size={10} /> {entry.anime.subCount || entry.anime.episodeCount}
                    </span>
                    {entry.anime.dubCount > 0 && (
                      <span className="ytw-order-card__counts">
                        <Mic size={10} /> {entry.anime.dubCount}
                      </span>
                    )}
                    {entry.anime.score !== null && (
                      <span className="ytw-order-card__score">
                        {entry.anime.score.toFixed(1)}
                        <Star size={9} fill="#ffd35a" color="#ffd35a" />
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Trailer Dialog */}
      {trailerOpen && (
        <div
          className="ytdlg-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`${anime.title} trailer`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setTrailerOpen(false);
          }}
        >
          <div className="ytdlg-panel" style={{ maxWidth: 680 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{anime.title} — Official PV</h3>
              <button
                type="button"
                className="yt-icon-button"
                aria-label="Close trailer"
                onClick={() => setTrailerOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <video
              src="/assets/media/sample-episode.mp4"
              poster={anime.banner ?? anime.poster}
              controls
              preload="metadata"
              playsInline
              style={{
                width: '100%',
                aspectRatio: '16 / 9',
                borderRadius: 12,
                background: '#050507',
                objectFit: 'cover',
              }}
            />
          </div>
        </div>
      )}
    </article>
  );
};
