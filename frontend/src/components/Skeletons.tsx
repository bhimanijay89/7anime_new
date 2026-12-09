import React from 'react';
import { AlertTriangle, RefreshCw, SearchX } from 'lucide-react';

export const AnimeCardSkeleton: React.FC<{ variant?: 'grid' | 'rail' }> = ({ variant = 'grid' }) => {
  const rootClass = variant === 'rail' ? 't10' : 'ac';
  const posterClass = variant === 'rail' ? 't10-poster' : 'ac-poster';
  return (
    <article className={`${rootClass} lg-skeleton-card`} aria-hidden="true">
      <div className={`${posterClass} lg-skeleton-poster`}>
        <div className="poster-clip lg-skeleton-surface">
          <div className="cov-cap lg-skeleton-cap">
            <div className="lg-skeleton-bar" style={{ height: 15, width: '78%', borderRadius: 6 }} />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6 }}>
              <div className="lg-skeleton-bar" style={{ height: 11, width: '44%', borderRadius: 999 }} />
              <div className="lg-skeleton-bar" style={{ height: 11, width: '26%', borderRadius: 999 }} />
            </div>
          </div>
        </div>
      </div>
    </article>
  );
};

export const SpotlightSkeleton: React.FC = () => {
  return (
    <section className="spot lg-skeleton-spot" aria-label="Loading featured anime" aria-busy="true">
      <div className="spot-visual lg-skeleton-surface" />
      <div className="spot-body">
        <div className="spot-copy">
          <div className="lg-skeleton-bar" style={{ height: 58, width: 'min(340px, 76vw)', borderRadius: 14, marginBottom: 14 }} />
          <div className="meta" style={{ marginBottom: 14 }}>
            <div className="lg-skeleton-bar" style={{ height: 28, width: 68, borderRadius: 999 }} />
            <div className="lg-skeleton-bar" style={{ height: 28, width: 64, borderRadius: 999 }} />
            <div className="lg-skeleton-bar" style={{ height: 28, width: 92, borderRadius: 999 }} />
            <div className="lg-skeleton-bar" style={{ height: 28, width: 78, borderRadius: 999 }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 20 }}>
            <div className="lg-skeleton-bar" style={{ height: 15, width: 'min(540px, 86vw)', borderRadius: 6 }} />
            <div className="lg-skeleton-bar" style={{ height: 15, width: 'min(420px, 68vw)', borderRadius: 6 }} />
          </div>
          <div className="actions">
            <div className="lg-skeleton-surface" style={{ height: 52, width: 156, borderRadius: 999 }} />
            <div className="lg-skeleton-surface" style={{ height: 48, width: 48, borderRadius: '50%' }} />
            <div className="lg-skeleton-surface" style={{ height: 48, width: 48, borderRadius: '50%' }} />
          </div>
        </div>
      </div>
    </section>
  );
};

export const RailSkeleton: React.FC<{ count?: number }> = ({ count = 6 }) => {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <AnimeCardSkeleton key={i} variant="rail" />
      ))}
    </>
  );
};

export const GridSkeleton: React.FC<{ count?: number }> = ({ count = 18 }) => {
  return (
    <div className="browse-grid">
      {Array.from({ length: count }).map((_, i) => (
        <AnimeCardSkeleton key={i} variant="grid" />
      ))}
    </div>
  );
};

export const DetailPageSkeleton: React.FC = () => {
  return (
    <div aria-label="Loading anime details" aria-busy="true">
      <section className="detail-hero">
        <div className="detail-backdrop lg-skeleton-surface" style={{ opacity: 0.7 }} />
        <div className="app-content-frame detail-hero-grid" style={{ paddingTop: 84, paddingBottom: 40 }}>
          <div className="detail-poster-col">
            <div
              className="lg-skeleton-surface"
              style={{ width: '100%', aspectRatio: '2 / 3', borderRadius: 18 }}
            />
          </div>
          <div className="detail-info-col" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="lg-skeleton-bar" style={{ height: 42, width: 'min(420px, 80%)', borderRadius: 12 }} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <div className="lg-skeleton-bar" style={{ height: 28, width: 72, borderRadius: 999 }} />
              <div className="lg-skeleton-bar" style={{ height: 28, width: 88, borderRadius: 999 }} />
              <div className="lg-skeleton-bar" style={{ height: 28, width: 96, borderRadius: 999 }} />
            </div>
            <div className="lg-skeleton-bar" style={{ height: 15, width: '90%', borderRadius: 6 }} />
            <div className="lg-skeleton-bar" style={{ height: 15, width: '74%', borderRadius: 6 }} />
            <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
              <div className="lg-skeleton-surface" style={{ height: 48, width: 164, borderRadius: 999 }} />
              <div className="lg-skeleton-surface" style={{ height: 48, width: 48, borderRadius: '50%' }} />
              <div className="lg-skeleton-surface" style={{ height: 48, width: 48, borderRadius: '50%' }} />
            </div>
          </div>
        </div>
      </section>
      <div className="app-content-frame" style={{ paddingBottom: 48 }}>
        <GridSkeleton count={6} />
      </div>
    </div>
  );
};

export const WatchPageSkeleton: React.FC = () => {
  return (
    <div className="watch-shell" aria-label="Loading player" aria-busy="true">
      <div className="watch-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div
            className="lg-skeleton-surface"
            style={{ width: '100%', aspectRatio: '16 / 9', borderRadius: 18 }}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <div className="lg-skeleton-surface" style={{ height: 38, width: 112, borderRadius: 999 }} />
            <div className="lg-skeleton-surface" style={{ height: 38, width: 96, borderRadius: 999 }} />
            <div className="lg-skeleton-surface" style={{ height: 38, width: 96, borderRadius: 999 }} />
          </div>
        </div>
        <div
          className="lg-skeleton-surface"
          style={{ borderRadius: 18, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 420 }}
        >
          <div className="lg-skeleton-bar" style={{ height: 36, width: '100%', borderRadius: 12 }} />
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="lg-skeleton-bar" style={{ height: 54, width: '100%', borderRadius: 12 }} />
          ))}
        </div>
      </div>
    </div>
  );
};

export const ErrorState: React.FC<{
  title?: string;
  message: string;
  onRetry?: () => void;
}> = ({
  title = 'Failed to load live data',
  message,
  onRetry,
}) => {
  return (
    <div
      style={{
        padding: '36px 24px',
        margin: '20px auto',
        maxWidth: 580,
        borderRadius: 16,
        background: 'rgba(239, 68, 68, 0.08)',
        border: '1px solid rgba(239, 68, 68, 0.25)',
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <AlertTriangle size={32} color="#f87171" />
      <h3 style={{ margin: 0, fontSize: 18, color: '#fca5a5' }}>{title}</h3>
      <p style={{ margin: 0, fontSize: 13.5, color: 'rgba(255, 255, 255, 0.75)', maxWidth: 440 }}>
        {message}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="watch-pill"
          aria-pressed="true"
          style={{
            marginTop: 8,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            background: 'rgba(239, 68, 68, 0.2)',
            border: '1px solid rgba(239, 68, 68, 0.4)',
            color: '#ffffff',
          }}
        >
          <RefreshCw size={14} />
          <span>Try Again</span>
        </button>
      )}
    </div>
  );
};

export const EmptyState: React.FC<{
  title?: string;
  message: string;
  onReset?: () => void;
  resetLabel?: string;
}> = ({
  title = 'No anime found',
  message,
  onReset,
  resetLabel = 'Reset Filters',
}) => {
  return (
    <div
      style={{
        padding: '48px 24px',
        margin: '20px auto',
        maxWidth: 500,
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <SearchX size={36} style={{ opacity: 0.4 }} />
      <h3 style={{ margin: 0, fontSize: 18, color: 'rgb(var(--c-text1, 255, 255, 255))' }}>
        {title}
      </h3>
      <p style={{ margin: 0, fontSize: 13.5, color: 'rgb(var(--c-text2, 160, 160, 170))' }}>
        {message}
      </p>
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          className="watch-pill"
          aria-pressed="true"
          style={{ marginTop: 8 }}
        >
          <span>{resetLabel}</span>
        </button>
      )}
    </div>
  );
};
