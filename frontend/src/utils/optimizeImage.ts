import type React from 'react';

export interface OptimizedImageResult {
  src: string;
  srcSet?: string;
  sizes?: string;
  fallbackSrc?: string;
}

export const CARD_COVER_SIZES = '(max-width: 767px) 169px, (max-width: 1200px) 185px, 223px';
export const HERO_BANNER_SIZES = '(max-width: 768px) 100vw, 1280px';

/** Global circuit breaker preventing repeated requests to image URLs that already failed once. */
export const failedImageUrls = new Set<string>();

export function markImageUrlFailed(rawUrl?: string | null): void {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return;
  if (failedImageUrls.size >= 1000) {
    const oldest = failedImageUrls.values().next().value;
    if (oldest) failedImageUrls.delete(oldest);
  }
  failedImageUrls.add(trimmed);
}

export function isImageUrlFailed(rawUrl?: string | null): boolean {
  const trimmed = rawUrl?.trim();
  return Boolean(trimmed && failedImageUrls.has(trimmed));
}

export function isValidHttpImageUrl(rawUrl?: string | null): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/') ||
    trimmed.includes('/api/image-proxy') ||
    trimmed.includes('?url=')
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Returns true strictly for official AniList CDN image URLs eligible for `wsrv.nl` WebP resizing.
 */
export function isAniListCdnUrl(rawUrl?: string | null): rawUrl is string {
  if (!isValidHttpImageUrl(rawUrl)) return false;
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
 * Never double-wraps already-proxied, `data:`, `blob:`, local `/assets`, or failed URLs.
 */
export function buildWsrvWebpUrl(rawUrl: string, width: number, quality = 80): string {
  if (!isAniListCdnUrl(rawUrl)) {
    return rawUrl;
  }
  const safeWidth = Math.max(40, Math.round(width));
  const safeQuality = Math.min(95, Math.max(40, Math.round(quality)));
  const proxied = `https://wsrv.nl/?url=${encodeURIComponent(rawUrl)}&w=${safeWidth}&output=webp&q=${safeQuality}`;
  if (isImageUrlFailed(proxied)) {
    return rawUrl;
  }
  return proxied;
}

/**
 * Optimizes anime card cover artwork via `wsrv.nl` WebP (`240w` / `360w`, default `w=320`)
 * while preserving the raw `s4.anilist.co` URL as a clean fallback and respecting failed URLs.
 */
export function getOptimizedCoverProps(
  posterUrl?: string | null,
  coverUrl?: string | null,
  localFallback = ''
): OptimizedImageResult {
  const rawPoster = posterUrl?.trim() || '';
  const rawCover = coverUrl?.trim() || '';
  const safePoster = rawPoster && !isImageUrlFailed(rawPoster) ? rawPoster : '';
  const safeCover = rawCover && !isImageUrlFailed(rawCover) ? rawCover : '';
  const bestAniList = isAniListCdnUrl(safeCover)
    ? safeCover
    : isAniListCdnUrl(safePoster)
      ? safePoster
      : '';

  if (bestAniList) {
    const src320 = buildWsrvWebpUrl(bestAniList, 320, 80);
    const src240 = buildWsrvWebpUrl(bestAniList, 240, 80);
    const src360 = buildWsrvWebpUrl(bestAniList, 360, 80);
    if (src320 === bestAniList || isImageUrlFailed(src320)) {
      return {
        src: safePoster || safeCover || localFallback,
        fallbackSrc: localFallback || undefined,
      };
    }
    return {
      src: src320,
      srcSet: `${src240} 240w, ${src360} 360w`,
      sizes: CARD_COVER_SIZES,
      fallbackSrc: safePoster || safeCover || localFallback || undefined,
    };
  }

  return {
    src: safePoster || safeCover || localFallback,
    fallbackSrc: localFallback || undefined,
  };
}

/**
 * Optimizes hero/detail banner artwork via responsive `wsrv.nl` WebP (`640w` / `1280w`).
 */
export function getOptimizedBannerProps(rawBannerUrl?: string | null): OptimizedImageResult {
  const trimmed = rawBannerUrl?.trim() || '';
  if (!trimmed || isImageUrlFailed(trimmed)) {
    return { src: '' };
  }

  if (isAniListCdnUrl(trimmed)) {
    const src1280 = buildWsrvWebpUrl(trimmed, 1280, 80);
    const src640 = buildWsrvWebpUrl(trimmed, 640, 80);
    if (src1280 === trimmed || isImageUrlFailed(src1280)) {
      return {
        src: trimmed,
        fallbackSrc: trimmed,
      };
    }
    return {
      src: src1280,
      srcSet: `${src640} 640w, ${src1280} 1280w`,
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
  if (!trimmed || isImageUrlFailed(trimmed)) {
    return { src: localFallback };
  }

  if (isAniListCdnUrl(trimmed)) {
    const proxied = buildWsrvWebpUrl(trimmed, width, 80);
    if (proxied === trimmed || isImageUrlFailed(proxied)) {
      return {
        src: trimmed,
        fallbackSrc: localFallback || undefined,
      };
    }
    return {
      src: proxied,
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
 * 1. Records the failing URL in `failedImageUrls` so it is never re-requested.
 * 2. If a `wsrv.nl` proxy URL failed, strips `srcset`/`sizes` and reverts to `rawOriginalUrl` (`s4.anilist.co`) if not also failed.
 * 3. Otherwise applies `localFallbackSrc` / `onExhausted`.
 */
export function handleOptimizedImageError(
  e: React.SyntheticEvent<HTMLImageElement>,
  rawOriginalUrl?: string | null,
  localFallbackSrc?: string,
  onExhausted?: () => void
): void {
  const img = e.currentTarget;
  const currentSrc = img.currentSrc || img.getAttribute('src') || '';
  if (currentSrc) {
    markImageUrlFailed(currentSrc);
  }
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

  if (hasProxy && rawOriginalUrl && !isImageUrlFailed(rawOriginalUrl) && img.dataset.proxyFallbackApplied !== 'true') {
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
    if (rawOriginalUrl && !isImageUrlFailed(rawOriginalUrl)) {
      img.src = rawOriginalUrl;
      return;
    }
  }

  if (localFallbackSrc && img.dataset.localFallbackApplied !== 'true') {
    img.dataset.localFallbackApplied = 'true';
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    img.src = localFallbackSrc;
    return;
  }

  onExhausted?.();
}
