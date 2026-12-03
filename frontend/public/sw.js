/* eslint-disable no-restricted-globals */
/**
 * 7Anime Service Worker (Phase 1: Web Push Delivery Only)
 * - Intentionally does NOT intercept or cache fetch requests so Vite assets,
 *   streaming playback, CORS requests, and Supabase auth remain completely untouched.
 */

const DEFAULT_ICON = '/pwa-192x192.png';
const DEFAULT_BADGE = '/pwa-badge-96.png';

/**
 * Validates and normalizes a push notification click target strictly as a
 * same-origin relative path. Rejects external origins, protocol-relative URLs,
 * backslashes, control characters, and dangerous schemes (javascript:, data:, etc.).
 */
function sanitizeNotificationPath(rawUrl, origin) {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return '/';
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) return '/';
  if (trimmed.startsWith('//')) return '/';

  // Explicitly require a clean root-relative path or same-origin HTTP(S) URL matching current origin
  if (!trimmed.startsWith('/')) {
    try {
      const candidate = new URL(trimmed);
      if (candidate.origin !== origin || (candidate.protocol !== 'https:' && candidate.protocol !== 'http:')) {
        return '/';
      }
      return `${candidate.pathname}${candidate.search}${candidate.hash}`;
    } catch {
      return '/';
    }
  }

  try {
    const resolved = new URL(trimmed, origin);
    if (resolved.origin !== origin) {
      return '/';
    }
    if (resolved.pathname.startsWith('//')) {
      return '/';
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return '/';
  }
}

function sanitizeImageUrl(rawImage, origin) {
  if (typeof rawImage !== 'string') return undefined;
  const trimmed = rawImage.trim();
  if (!trimmed || trimmed.length > 1024) return undefined;
  try {
    const parsed = new URL(trimmed, origin);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (parsed.origin === origin && parsed.pathname.startsWith('/')) {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parsePushPayload(eventData, origin) {
  let rawObj = null;
  let fallbackText = '';

  if (eventData) {
    try {
      rawObj = eventData.json();
    } catch {
      try {
        fallbackText = String(eventData.text() || '').trim();
      } catch {
        fallbackText = '';
      }
    }
  }

  const obj = rawObj && typeof rawObj === 'object' ? rawObj : {};
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim().slice(0, 120)
      : '7Anime Episode Alert';
  const body =
    typeof obj.body === 'string' && obj.body.trim()
      ? obj.body.trim().slice(0, 240)
      : fallbackText
        ? fallbackText.slice(0, 240)
        : 'A new episode from your followed anime is now available.';

  const tag =
    typeof obj.tag === 'string' && obj.tag.trim()
      ? obj.tag.trim().slice(0, 64)
      : `7anime-notif-${Date.now()}`;

  const safePath = sanitizeNotificationPath(obj.url, origin);
  const safeImage = sanitizeImageUrl(obj.image, origin);

  const options = {
    body,
    icon: sanitizeImageUrl(obj.icon, origin) || DEFAULT_ICON,
    badge: sanitizeImageUrl(obj.badge, origin) || DEFAULT_BADGE,
    tag,
    renotify: false,
    timestamp: typeof obj.timestamp === 'number' ? obj.timestamp : Date.now(),
    data: {
      url: safePath,
      notificationId: typeof obj.notificationId === 'string' ? obj.notificationId : null,
      anilistId: typeof obj.anilistId === 'number' ? obj.anilistId : null,
      episodeNumber: typeof obj.episodeNumber === 'number' ? obj.episodeNumber : null,
    },
  };

  if (safeImage) {
    options.image = safeImage;
  }

  return { title, options };
}

self.addEventListener('install', () => {
  if (typeof self.skipWaiting === 'function') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  if (self.clients && typeof self.clients.claim === 'function') {
    event.waitUntil(self.clients.claim());
  }
});

self.addEventListener('push', (event) => {
  const origin = self.location && self.location.origin ? self.location.origin : 'https://7anime-new.vercel.app';
  const parsed = parsePushPayload(event && event.data, origin);
  event.waitUntil(self.registration.showNotification(parsed.title, parsed.options));
});

self.addEventListener('notificationclick', (event) => {
  if (event && event.notification && typeof event.notification.close === 'function') {
    event.notification.close();
  }

  const origin = self.location && self.location.origin ? self.location.origin : 'https://7anime-new.vercel.app';
  const rawUrl = event && event.notification && event.notification.data ? event.notification.data.url : '/';
  const safeRelativePath = sanitizeNotificationPath(rawUrl, origin);
  const targetUrl = `${origin}${safeRelativePath}`;

  event.waitUntil(
    (async () => {
      if (!self.clients || typeof self.clients.matchAll !== 'function') return;
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of clientList) {
        try {
          const clientOrigin = new URL(client.url).origin;
          if (clientOrigin === origin) {
            if (typeof client.navigate === 'function' && client.url !== targetUrl) {
              await client.navigate(targetUrl);
            }
            if (typeof client.focus === 'function') {
              await client.focus();
            }
            return;
          }
        } catch {
          // Ignore malformed client URL and continue scanning
        }
      }

      if (typeof self.clients.openWindow === 'function') {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});

// Expose helpers cleanly on ServiceWorkerGlobalScope for unit verification
self.__SEVENANIME_SW__ = {
  sanitizeNotificationPath,
  parsePushPayload,
};
