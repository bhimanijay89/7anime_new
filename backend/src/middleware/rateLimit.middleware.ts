import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { AuthenticatedRequest } from './auth.middleware.js';

interface WindowBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  maxBuckets?: number;
}

/**
 * Bounded sliding-window rate limiter keyed by authenticated user ID or client IP.
 * Prevents unbounded memory growth by evicting expired/oldest buckets past maxBuckets.
 */
export function createRateLimitMiddleware(options: RateLimitOptions): RequestHandler {
  const { windowMs, maxRequests, keyPrefix, maxBuckets = 5000 } = options;
  const buckets = new Map<string, WindowBucket>();

  const pruneTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets.entries()) {
      if (now >= b.resetAt) {
        buckets.delete(k);
      }
    }
  }, Math.max(30_000, windowMs));
  pruneTimer.unref?.();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const authUser = (req as AuthenticatedRequest).user?.id;
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${authUser ? `u:${authUser}` : `ip:${ip}`}`;

    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      if (buckets.size >= maxBuckets) {
        // Evict oldest insertion entry (Map preserves insertion order)
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
      bucket = { count: 0, resetAt: now + windowMs };
    }

    bucket.count += 1;
    // Refresh LRU position cleanly
    buckets.delete(key);
    buckets.set(key, bucket);

    const remaining = Math.max(0, maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (bucket.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        success: false,
        error: 'Too many requests',
        message: 'Rate limit exceeded. Please wait a moment and try again.',
      });
      return;
    }

    next();
  };
}
