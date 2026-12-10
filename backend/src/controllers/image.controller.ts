import type { Request, Response } from 'express';

export const ALLOWED_IMAGE_HOSTS = new Set<string>([
  's4.anilist.co',
  'img.anili.st',
  'cdn.myanimelist.net',
  'media.kitsu.app',
  'artworks.thetvdb.com',
]);

const ALLOWED_IMAGE_MIME_PREFIXES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
];

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MiB hard cap
const FOUR_DAYS_CACHE_HEADER = 'public, max-age=345600, immutable';

/**
 * Validates that an upstream image URL targets strictly HTTPS on an allowlisted anime CDN host.
 */
export function validateAllowedImageUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_IMAGE_HOSTS.has(host)) {
    return null;
  }

  return parsed;
}

/**
 * Self-hosted HTTPS image relay fallback for direct-CDN blocked environments.
 * GET /api/img?url=<encoded_https_url>
 */
export async function relayImage(req: Request, res: Response): Promise<void> {
  const targetUrl = validateAllowedImageUrl(req.query.url);
  if (!targetUrl) {
    res.status(403).json({
      success: false,
      error: 'Invalid or disallowed image origin.',
    });
    return;
  }

  try {
    let currentUrl = targetUrl;
    let upstream: globalThis.Response | null = null;

    // Follow at most 2 validated HTTPS redirects on allowlisted CDN hosts only
    for (let hop = 0; hop < 3; hop += 1) {
      const response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8',
          'User-Agent': '7Anime-ImageRelay/1.0',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        const nextUrl = location ? validateAllowedImageUrl(new URL(location, currentUrl).toString()) : null;
        if (!nextUrl) {
          res.status(403).json({ success: false, error: 'Disallowed image redirect origin.' });
          return;
        }
        currentUrl = nextUrl;
        continue;
      }

      upstream = response;
      break;
    }

    if (!upstream || !upstream.ok) {
      res.status(upstream?.status === 404 ? 404 : 502).json({
        success: false,
        error: 'Failed to fetch upstream image.',
      });
      return;
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_IMAGE_MIME_PREFIXES.includes(contentType)) {
      res.status(415).json({
        success: false,
        error: 'Unsupported upstream media type.',
      });
      return;
    }

    const contentLength = Number(upstream.headers.get('content-length') || '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
      res.status(413).json({
        success: false,
        error: 'Upstream image exceeds maximum size limit.',
      });
      return;
    }

    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
      res.status(buffer.byteLength === 0 ? 502 : 413).json({
        success: false,
        error: 'Upstream image payload invalid.',
      });
      return;
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', FOUR_DAYS_CACHE_HEADER);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.status(200).send(buffer);
  } catch (err) {
    console.warn('[ImageController.relayImage] Relay failed:', (err as Error)?.message);
    res.status(502).json({
      success: false,
      error: 'Unable to relay upstream image.',
    });
  }
}
