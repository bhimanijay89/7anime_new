import React, { memo, useState } from 'react';
import { imageTracker } from '@/src/services/cache';
import {
  getOptimizedThumbProps,
  handleOptimizedImageError,
} from '@/src/utils/optimizeImage';

export interface EpisodeThumbnailProps {
  src?: string | null;
  alt?: string;
  episodeNumber: number;
  hideThumbs?: boolean;
  className?: string;
  loading?: 'lazy' | 'eager';
  style?: React.CSSProperties;
  fontSize?: number;
  wrapInPlaceholderDiv?: boolean;
  customFallback?: (episodeNumber: number) => React.ReactNode;
}

export const EpisodeThumbnail: React.FC<EpisodeThumbnailProps> = memo(({
  src,
  alt = '',
  episodeNumber,
  hideThumbs = false,
  className,
  loading = 'lazy',
  style,
  fontSize = 28,
  wrapInPlaceholderDiv = false,
  customFallback,
}) => {
  const [hasError, setHasError] = useState(false);
  const [prevSrc, setPrevSrc] = useState(src);

  if (src !== prevSrc) {
    setPrevSrc(src);
    setHasError(false);
  }

  // If hidden, missing src, or confirmed broken in cache, display designed badge immediately
  const isBroken = Boolean(src && imageTracker.isBroken(src));

  if (hideThumbs || !src || hasError || isBroken) {
    if (customFallback) {
      return <>{customFallback(episodeNumber)}</>;
    }
    const badge = (
      <span className="cw-placeholder-number" style={{ fontSize }}>
        {String(episodeNumber).padStart(2, '0')}
      </span>
    );
    return wrapInPlaceholderDiv ? <div className="cw-placeholder">{badge}</div> : badge;
  }

  const thumbOpt = getOptimizedThumbProps(src, 480);

  return (
    <img
      src={thumbOpt.src}
      alt={alt}
      width={320}
      height={180}
      loading={loading}
      decoding="async"
      onError={(e) => {
        handleOptimizedImageError(e, src, undefined, () => {
          imageTracker.markBroken(src);
          setHasError(true);
        });
      }}
      className={className}
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'cover',
        display: 'block',
        ...style,
      }}
    />
  );
});
EpisodeThumbnail.displayName = 'EpisodeThumbnail';
