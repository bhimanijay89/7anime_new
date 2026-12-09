import type React from 'react';

export interface OptimizedImageResult {
  src: string;
  srcSet?: string;
  sizes?: string;
  fallbackSrc?: string;
}

export const CARD_COVER_SIZES = '(max-width: 767px) 169px, (max-width: 1200px) 185px, 223px';
export const HERO_BANNER_SIZES = '(max-width: 768px) 100vw, 1280px';

/**
 * Returns true strictly for official AniList CDN image URLs eligible for `wsrv.nl` WebP resizing.
 */
export function isAniListCdnUrl(rawUrl?: string | null): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.hostname.toLowerCase() === 's4.anilist.co';
  } catch {
    return false;
  }
}

/**
 * Builds a responsive `wsrv.nl` WebP proxy URL for an `s4.anilist.co` asset.
 */
export function buildWsrvWebpUrl(rawUrl: string, width: number, quality = 80): string {
  if (!isAniListCdnUrl(rawUrl)) {
    return rawUrl;
  }
  const safeWidth = Math.max(40, Math.round(width));
  const safeQuality = Math.min(95, Math.max(40, Math.round(quality)));
  return `https://wsrv.nl/?url=${encodeURIComponent(rawUrl)}&w=${safeWidth}&output=webp&q=${safeQuality}`;
}

/**
 * Optimizes anime card cover artwork via `wsrv.nl` WebP (`240w` / `360w`, default `w=320`)
 * while preserving the raw `s4.anilist.co` URL as a clean fallback.
 */
export function getOptimizedCoverProps(
  posterUrl?: string | null,
  coverUrl?: string | null,
  localFallback = ''
): OptimizedImageResult {
  const rawPoster = posterUrl?.trim() || '';
  const rawCover = coverUrl?.trim() || '';
  const bestAniList = isAniListCdnUrl(rawCover)
    ? rawCover
    : isAniListCdnUrl(rawPoster)
      ? rawPoster
      : '';

  if (bestAniList) {
    return {
      src: buildWsrvWebpUrl(bestAniList, 320, 80),
      srcSet: `${buildWsrvWebpUrl(bestAniList, 240, 80)} 240w, ${buildWsrvWebpUrl(bestAniList, 360, 80)} 360w`,
      sizes: CARD_COVER_SIZES,
      fallbackSrc: rawPoster || rawCover || localFallback || undefined,
    };
  }

  return {
    src: rawPoster || rawCover || localFallback,
    fallbackSrc: localFallback || undefined,
  };
}

/**
 * Optimizes hero/detail banner artwork via responsive `wsrv.nl` WebP (`640w` / `1280w`).
 */
export function getOptimizedBannerProps(rawBannerUrl?: string | null): OptimizedImageResult {
  const trimmed = rawBannerUrl?.trim() || '';
  if (!trimmed) {
    return { src: '' };
  }

  if (isAniListCdnUrl(trimmed)) {
    return {
      src: buildWsrvWebpUrl(trimmed, 1280, 80),
      srcSet: `${buildWsrvWebpUrl(trimmed, 640, 80)} 640w, ${buildWsrvWebpUrl(trimmed, 1280, 80)} 1280w`,
      sizes: HERO_BANNER_SIZES,
      fallbackSrc: trimmed,
    };
  }

  return {
    src: trimmed,
    fallbackSrc: trimmed,
  };
}

/**
 * Optimizes compact thumbnails (schedule cards, comment posters, episode thumbnails, sidebar cards).
 */
export function getOptimizedThumbProps(
  rawUrl?: string | null,
  width = 320,
  localFallback = ''
): OptimizedImageResult {
  const trimmed = rawUrl?.trim() || '';
  if (!trimmed) {
    return { src: localFallback };
  }

  if (isAniListCdnUrl(trimmed)) {
    return {
      src: buildWsrvWebpUrl(trimmed, width, 80),
      fallbackSrc: trimmed,
    };
  }

  return {
    src: trimmed,
    fallbackSrc: localFallback || undefined,
  };
}

/**
 * Handles `<img>` load failure safely:
 * 1. If a `wsrv.nl` proxy URL failed, strips `srcset`/`sizes` and reverts to `rawOriginalUrl` (`s4.anilist.co`).
 * 2. If the raw URL also fails (or was never proxied), applies `localFallbackSrc` / `onExhausted`.
 */
export function handleOptimizedImageError(
  e: React.SyntheticEvent<HTMLImageElement>,
  rawOriginalUrl?: string | null,
  localFallbackSrc?: string,
  onExhausted?: () => void
): void {
  const img = e.currentTarget;
  const currentSrc = img.currentSrc || img.getAttribute('src') || '';
  const hasProxy = currentSrc.includes('wsrv.nl') || (img.getAttribute('srcset') || '').includes('wsrv.nl');

  const hasCorsAttr =
    (typeof img.hasAttribute === 'function' && img.hasAttribute('crossorigin')) ||
    Boolean(img.crossOrigin);

  const clearCors = () => {
    if (typeof img.removeAttribute === 'function') {
      img.removeAttribute('crossorigin');
    }
    if ('crossOrigin' in img) {
      img.crossOrigin = null;
    }
  };

  if (hasProxy && rawOriginalUrl && img.dataset.proxyFallbackApplied !== 'true') {
    img.dataset.proxyFallbackApplied = 'true';
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    if (hasCorsAttr) {
      clearCors();
    }
    img.src = rawOriginalUrl;
    return;
  }

  if (hasCorsAttr && img.dataset.corsFallbackApplied !== 'true') {
    img.dataset.corsFallbackApplied = 'true';
    clearCors();
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    if (rawOriginalUrl) {
      img.src = rawOriginalUrl;
    } else if (currentSrc) {
      img.src = currentSrc;
    }
    return;
  }

  if (img.getAttribute('srcset')) {
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    return;
  }

  if (localFallbackSrc && img.dataset.localFallbackApplied !== 'true') {
    img.dataset.localFallbackApplied = 'true';
    img.src = localFallbackSrc;
    return;
  }

  onExhausted?.();
}
