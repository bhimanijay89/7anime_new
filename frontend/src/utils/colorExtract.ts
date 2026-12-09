import { useEffect, useState } from 'react';

const MAX_CACHE_SIZE = 240;
const DEFAULT_RGB = '178, 156, 224';
const rgbCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

function setCachedRgb(url: string, rgb: string) {
  if (rgbCache.size >= MAX_CACHE_SIZE) {
    const oldest = rgbCache.keys().next().value;
    if (oldest) rgbCache.delete(oldest);
  }
  rgbCache.set(url, rgb);
}

/**
 * Computes a jewel-toned RGB fallback deterministically from URL or seed string
 * when an image cannot be canvas-sampled due to CORS or before decode finishes.
 */
export function getDeterministicMoodRgb(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const palette: [number, number, number][] = [
    [156, 178, 255], // crystal sapphire
    [224, 156, 224], // amethyst bloom
    [138, 216, 224], // aqua prism
    [244, 166, 152], // sakura coral
    [184, 160, 248], // violet refraction
    [142, 224, 186], // jade crystal
  ];
  const [r, g, b] = palette[Math.abs(hash) % palette.length];
  return `${r}, ${g}, ${b}`;
}

function boostSaturation(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === 0) return [178, 156, 224];
  // Lift dim or muddy dark colors slightly so the tightly bounded border glow stays crisp
  const lum = (max + min) / 2;
  let boost = 1;
  if (lum < 90) {
    boost = Math.min(2.1, 130 / Math.max(24, lum));
  }
  const avg = (r + g + b) / 3;
  const satGain = 1.28;
  const cr = Math.max(0, Math.min(255, Math.round((avg + (r - avg) * satGain) * boost)));
  const cg = Math.max(0, Math.min(255, Math.round((avg + (g - avg) * satGain) * boost)));
  const cb = Math.max(0, Math.min(255, Math.round((avg + (b - avg) * satGain) * boost)));
  return [cr, cg, cb];
}

function toSamplingUrl(rawUrl: string): string {
  if (!rawUrl || rawUrl.startsWith('data:') || rawUrl.startsWith('/')) {
    return rawUrl;
  }
  if (rawUrl.startsWith('https://wsrv.nl/')) {
    return rawUrl;
  }
  if (/^https?:\/\//i.test(rawUrl)) {
    return `https://wsrv.nl/?url=${encodeURIComponent(rawUrl)}&w=32&output=webp&q=60`;
  }
  return rawUrl;
}

export async function extractDominantRgb(rawUrl: string): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return getDeterministicMoodRgb(rawUrl || 'default');
  }
  if (!rawUrl) return DEFAULT_RGB;

  const cached = rgbCache.get(rawUrl);
  if (cached) return cached;

  const pending = inFlight.get(rawUrl);
  if (pending) return pending;

  const promise = new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    const finish = (rgb: string) => {
      setCachedRgb(rawUrl, rgb);
      inFlight.delete(rawUrl);
      resolve(rgb);
    };

    const timer = window.setTimeout(() => {
      finish(getDeterministicMoodRgb(rawUrl));
    }, 2800);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        const size = 12;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          finish(getDeterministicMoodRgb(rawUrl));
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let weightSum = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 120) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const saturation = max === 0 ? 0 : (max - min) / max;
          const brightness = (r + g + b) / (3 * 255);
          // Favor vivid midtone highlights over dark blacks or blown-out whites
          const midWeight = brightness > 0.12 && brightness < 0.88 ? 1.5 : 0.4;
          const weight = (0.35 + saturation * 3.0) * midWeight;

          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          weightSum += weight;
        }

        if (weightSum <= 0) {
          finish(getDeterministicMoodRgb(rawUrl));
          return;
        }

        const [br, bg, bb] = boostSaturation(
          rSum / weightSum,
          gSum / weightSum,
          bSum / weightSum
        );
        finish(`${br}, ${bg}, ${bb}`);
      } catch {
        finish(getDeterministicMoodRgb(rawUrl));
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      finish(getDeterministicMoodRgb(rawUrl));
    };

    img.src = toSamplingUrl(rawUrl);
  });

  inFlight.set(rawUrl, promise);
  return promise;
}

export function useDominantColor(url?: string | null, enabled = true): string {
  const [rgb, setRgb] = useState<string>(() => {
    if (!url) return DEFAULT_RGB;
    return rgbCache.get(url) ?? getDeterministicMoodRgb(url);
  });

  useEffect(() => {
    if (!enabled || !url) return;
    let active = true;
    const cached = rgbCache.get(url);
    if (cached) {
      setRgb(cached);
      return;
    }
    setRgb(getDeterministicMoodRgb(url));
    extractDominantRgb(url).then((next) => {
      if (active) setRgb(next);
    });
    return () => {
      active = false;
    };
  }, [url, enabled]);

  return rgb;
}
