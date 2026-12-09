import { useEffect, useState } from 'react';
import { apiClient } from '@/src/services/apiClient';

const MAX_LOGO_CACHE = 400;
const logoCache = new Map<number, string | null>();
const queuedIds = new Set<number>();
const listeners = new Map<number, Set<(url: string | null) => void>>();
let flushTimer: number | null = null;

function notifyId(id: number, url: string | null) {
  if (logoCache.size >= MAX_LOGO_CACHE) {
    const oldest = logoCache.keys().next().value;
    if (oldest !== undefined) logoCache.delete(oldest);
  }
  logoCache.set(id, url);
  const subs = listeners.get(id);
  if (subs) {
    for (const cb of subs) cb(url);
  }
}

async function flushLogoQueue() {
  flushTimer = null;
  const ids = Array.from(queuedIds);
  queuedIds.clear();
  if (ids.length === 0) return;

  // Batch into groups of 24 to match backend limits cleanly
  for (let i = 0; i < ids.length; i += 24) {
    const chunk = ids.slice(i, i + 24);
    try {
      const resultMap = await apiClient.getBatchLogos(chunk);
      for (const id of chunk) {
        const hit = resultMap?.[String(id)];
        const valid =
          hit && hit.logoUrl && hit.verificationStatus !== 'rejected'
            ? hit.logoUrl
            : null;
        notifyId(id, valid);
      }
    } catch {
      for (const id of chunk) {
        notifyId(id, null);
      }
    }
  }
}

export function requestAnimeLogo(
  anilistId: number | null | undefined,
  onResolve?: (url: string | null) => void
): () => void {
  const num = Number(anilistId);
  if (!Number.isInteger(num) || num <= 0) {
    return () => {};
  }

  if (logoCache.has(num)) {
    const cached = logoCache.get(num) ?? null;
    if (onResolve) onResolve(cached);
    return () => {};
  }

  if (onResolve) {
    let subs = listeners.get(num);
    if (!subs) {
      subs = new Set();
      listeners.set(num, subs);
    }
    subs.add(onResolve);
  }

  queuedIds.add(num);
  if (flushTimer === null && typeof window !== 'undefined') {
    flushTimer = window.setTimeout(() => {
      void flushLogoQueue();
    }, 65);
  }

  return () => {
    if (onResolve) {
      const subs = listeners.get(num);
      if (subs) {
        subs.delete(onResolve);
        if (subs.size === 0) listeners.delete(num);
      }
    }
  };
}

export function useAnimeClearLogo(
  anilistId: number | null | undefined,
  initialLogo?: string | null
): string | null {
  const numericId = Number(anilistId);
  const [logoUrl, setLogoUrl] = useState<string | null>(() => {
    if (initialLogo) return initialLogo;
    if (Number.isInteger(numericId) && numericId > 0 && logoCache.has(numericId)) {
      return logoCache.get(numericId) ?? null;
    }
    return null;
  });

  useEffect(() => {
    if (initialLogo) {
      setLogoUrl(initialLogo);
      return;
    }
    if (!Number.isInteger(numericId) || numericId <= 0) {
      setLogoUrl(null);
      return;
    }
    if (logoCache.has(numericId)) {
      setLogoUrl(logoCache.get(numericId) ?? null);
      return;
    }
    let active = true;
    const cancel = requestAnimeLogo(numericId, (resolved) => {
      if (active) setLogoUrl(resolved);
    });
    return () => {
      active = false;
      cancel();
    };
  }, [numericId, initialLogo]);

  return logoUrl;
}
