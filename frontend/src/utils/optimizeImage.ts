import type React from 'react';

export interface OptimizedImageResult {
  src: string;
  srcSet?: string;
  sizes?: string;
  fallbackSrc?: string;
  candidates: string[];
}

export interface BannerImageSources {
  banner?: string | null;
  bannerImage?: string | null;
  cover?: string | null;
  coverImage?: string | null;
  coverImageExtraLarge?: string | null;
  coverImageLarge?: string | null;
  poster?: string | null;
}

export interface PosterImageSources {
  poster?: string | null;
  cover?: string | null;
  coverImage?: string | null;
  coverImageExtraLarge?: string | null;
  coverImageLarge?: string | null;
  banner?: string | null;
  bannerImage?: string | null;
}

export const DEFAULT_BANNER_PLACEHOLDER = '/placeholder-banner.svg';
export const DEFAULT_POSTER_PLACEHOLDER = '/placeholder-poster.svg';
export const CARD_COVER_SIZES = '(max-width: 767px) 169px, (max-width: 1200px) 185px, 223px';
export const HERO_BANNER_SIZES = '(max-width: 768px) 100vw, 1280px';

export const TRUSTED_IMAGE_CDN_HOSTS = new Set<string>([
  's4.anilist.co',
  'img.anili.st',
  'cdn.myanimelist.net',
  'media.kitsu.app',
  'artworks.thetvdb.com',
]);

/** Global circuit breaker preventing repeated requests to image URLs that already failed. */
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
    trimmed.includes('/api/img') ||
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

export function isAniListCdnUrl(rawUrl?: string | null): rawUrl is string {
  if (!isValidHttpImageUrl(rawUrl)) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return host === 's4.anilist.co' || host === 'img.anili.st';
  } catch {
    return false;
  }
}

export function isRelayableCdnUrl(rawUrl?: string | null): rawUrl is string {
  if (!isValidHttpImageUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' && TRUSTED_IMAGE_CDN_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Upgrades known low-resolution CDN image variants to their highest-resolution direct equivalents.
 * - AniList: /cover/small/ & /cover/medium/ -> /cover/large/
 * - MyAnimeList: /images/...t.jpg & bare /images/.../<id>.jpg -> <id>l.jpg (and .webp)
 * - Kitsu: /tiny & /small -> /large (while keeping /large or /original intact)
 */
export function upgradeHighResImageUrl(rawUrl?: string | null): string {
  const trimmed = rawUrl?.trim() || '';
  if (!trimmed) return '';
  if (!isValidHttpImageUrl(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    if (host === 's4.anilist.co' || host === 'img.anili.st') {
      parsed.protocol = 'https:';
      parsed.pathname = parsed.pathname.replace(/\/cover\/(small|medium)\//i, '/cover/large/');
      return parsed.toString();
    }

    if (host === 'cdn.myanimelist.net') {
      parsed.protocol = 'https:';
      parsed.pathname = parsed.pathname
        .replace(/(\/\d+)t\.(jpg|jpeg|webp)$/i, '$1l.$2')
        .replace(/(\/\d+)\.(jpg|jpeg|webp)$/i, '$1l.$2');
      return parsed.toString();
    }

    if (host === 'media.kitsu.app' || host === 'media.kitsu.io') {
      parsed.protocol = 'https:';
      parsed.pathname = parsed.pathname
        .replace(/\/(tiny|small)(\.[a-z0-9]+)$/i, '/large$2')
        .replace(/\/(tiny|small)\//i, '/large/');
      return parsed.toString();
    }

    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function resolveImageApiBaseUrl(): string {
  const env = (import.meta as { env?: Record<string, unknown> }).env || {};
  const isDev = Boolean(env.DEV);
  if (isDev) {
    const devOverride = String(env.VITE_DEV_API_BASE_URL || '').trim();
    const raw = devOverride || 'http://localhost:3001/api';
    const clean = raw.replace(/\/+$/, '');
    return clean.endsWith('/api') ? clean : `${clean}/api`;
  }

  const configuredApi = String(env.VITE_API_BASE_URL || env.VITE_API_URL || '').trim();
  const hostname = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
  const isVercelHost = hostname === '7anime-new.vercel.app' || hostname.endsWith('.vercel.app');

  if (configuredApi && !isVercelHost) {
    const clean = configuredApi.replace(/\/+$/, '');
    return clean.endsWith('/api') ? clean : `${clean}/api`;
  }
  if (isVercelHost || !hostname) {
    return '/api';
  }
  return 'https://sevenanime-new.onrender.com/api';
}

/**
 * Builds self-hosted `/api/img?url=...` relay URL used strictly as a secondary fallback
 * when a direct trusted CDN request fails in the visitor's browser.
 */
export function buildSelfHostedImageRelayUrl(rawUrl?: string | null): string | null {
  const upgraded = upgradeHighResImageUrl(rawUrl);
  if (!isRelayableCdnUrl(upgraded)) return null;
  const relayUrl = `${resolveImageApiBaseUrl()}/img?url=${encodeURIComponent(upgraded)}`;
  if (isImageUrlFailed(relayUrl)) return null;
  return relayUrl;
}

function dedupeImageCandidates(rawCandidates: Array<string | null | undefined>): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawCandidates) {
    const candidate = upgradeHighResImageUrl(raw);
    if (!candidate || seen.has(candidate) || isImageUrlFailed(candidate)) continue;
    seen.add(candidate);
    result.push(candidate);
  }

  return result;
}

/**
 * Ordered fallback chain for wide Hero / Upcoming / Detail backdrops:
 * [bannerImage, coverImageExtraLarge, coverImageLarge, coverImage, '/placeholder-banner.svg']
 */
export function buildBannerFallbackChain(
  sources: BannerImageSources,
  placeholder = DEFAULT_BANNER_PLACEHOLDER
): string[] {
  const chain = dedupeImageCandidates([
    sources.bannerImage,
    sources.banner,
    sources.coverImageExtraLarge,
    sources.coverImageLarge,
    sources.coverImage,
    sources.cover,
    sources.poster,
  ]);

  if (placeholder && !chain.includes(placeholder) && !isImageUrlFailed(placeholder)) {
    chain.push(placeholder);
  }
  return chain;
}

/**
 * Ordered fallback chain for portrait cards & posters:
 * [coverImageExtraLarge, coverImageLarge, coverImage, bannerImage, '/placeholder-poster.svg']
 */
export function buildPosterFallbackChain(
  sources: PosterImageSources,
  placeholder = DEFAULT_POSTER_PLACEHOLDER
): string[] {
  const chain = dedupeImageCandidates([
    sources.coverImageExtraLarge,
    sources.coverImageLarge,
    sources.coverImage,
    sources.cover,
    sources.poster,
    sources.bannerImage,
    sources.banner,
  ]);

  if (placeholder && !chain.includes(placeholder) && !isImageUrlFailed(placeholder)) {
    chain.push(placeholder);
  }
  return chain;
}

/**
 * Serves the highest-resolution direct CDN cover URL cleanly without external compression proxies.
 */
export function getOptimizedCoverProps(
  posterUrl?: string | null,
  coverUrl?: string | null,
  localFallback = DEFAULT_POSTER_PLACEHOLDER,
  bannerUrl?: string | null
): OptimizedImageResult {
  const candidates = buildPosterFallbackChain(
    {
      cover: coverUrl,
      poster: posterUrl,
      banner: bannerUrl,
    },
    localFallback
  );

  return {
    src: candidates[0] || localFallback,
    fallbackSrc: candidates[1] || localFallback || undefined,
    candidates,
  };
}

/**
 * Serves full-HD direct CDN banner URL cleanly without external compression proxies.
 */
export function getOptimizedBannerProps(
  rawBannerUrl?: string | null,
  extraFallbackSources?: Omit<BannerImageSources, 'banner' | 'bannerImage'>,
  localFallback = DEFAULT_BANNER_PLACEHOLDER
): OptimizedImageResult {
  const candidates = buildBannerFallbackChain(
    {
      banner: rawBannerUrl,
      ...extraFallbackSources,
    },
    rawBannerUrl || extraFallbackSources ? localFallback : ''
  );

  if (candidates.length === 0) {
    return { src: '', candidates: [] };
  }

  return {
    src: candidates[0],
    fallbackSrc: candidates[1] || localFallback || undefined,
    candidates,
  };
}

/**
 * Serves direct CDN thumbnails upgraded to full resolution when available.
 */
export function getOptimizedThumbProps(
  rawUrl?: string | null,
  _width = 320,
  localFallback = ''
): OptimizedImageResult {
  const candidates = dedupeImageCandidates([rawUrl, localFallback]);
  return {
    src: candidates[0] || localFallback,
    fallbackSrc: candidates[1] || localFallback || undefined,
    candidates,
  };
}

function parseTriedSet(raw?: string): Set<string> {
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

/**
 * Multi-stage resilient image error handler:
 * 1. Records failing URL in `failedImageUrls`.
 * 2. Clears any `srcset`, `sizes`, and `crossOrigin` attribute cleanly.
 * 3. If the failing URL was a direct allowlisted CDN URL, tries self-hosted `/api/img?url=...` ONCE.
 * 4. Otherwise advances sequentially across remaining candidates + `localFallbackSrc`.
 * 5. Calls `onExhausted()` once all candidates are exhausted (never leaks broken alt glyph).
 */
export function handleOptimizedImageError(
  e: React.SyntheticEvent<HTMLImageElement>,
  rawOriginalUrl?: string | null,
  localFallbackSrc?: string,
  onExhausted?: () => void,
  extraCandidates: Array<string | null | undefined> = []
): void {
  const img = e.currentTarget;
  const currentSrc = img.currentSrc || img.getAttribute('src') || '';
  const tried = parseTriedSet(img.dataset.triedUrls);

  if (currentSrc) {
    markImageUrlFailed(currentSrc);
    tried.add(currentSrc);
  }

  if (typeof img.removeAttribute === 'function') {
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    if (img.hasAttribute('crossorigin')) {
      img.removeAttribute('crossorigin');
    }
  }
  if ('crossOrigin' in img) {
    img.crossOrigin = null;
  }

  const isAlreadyRelay = currentSrc.includes('/api/img?url=');
  if (!isAlreadyRelay && isRelayableCdnUrl(currentSrc)) {
    const relayUrl = buildSelfHostedImageRelayUrl(currentSrc);
    if (relayUrl && !tried.has(relayUrl) && !isImageUrlFailed(relayUrl)) {
      tried.add(relayUrl);
      img.dataset.triedUrls = JSON.stringify(Array.from(tried));
      img.dataset.relayFallbackApplied = 'true';
      img.src = relayUrl;
      return;
    }
  }

  const remaining = dedupeImageCandidates([rawOriginalUrl, ...extraCandidates, localFallbackSrc]);
  const nextCandidate = remaining.find((candidate) => !tried.has(candidate));

  if (nextCandidate) {
    tried.add(nextCandidate);
    img.dataset.triedUrls = JSON.stringify(Array.from(tried));
    if (nextCandidate === localFallbackSrc) {
      img.dataset.localFallbackApplied = 'true';
    }
    img.src = nextCandidate;
    return;
  }

  img.dataset.triedUrls = JSON.stringify(Array.from(tried));
  img.style.display = 'none';
  onExhausted?.();
}
