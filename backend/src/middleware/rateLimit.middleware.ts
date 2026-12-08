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
  ipBackstopMax?: number;
}

/**
 * Bounded sliding-window layered rate limiter:
 * - Keys authenticated callers by verified user ID (with IP backstop)
 * - Keys anonymous callers by client IP
 */
export function createRateLimitMiddleware(options: RateLimitOptions): RequestHandler {
  const {
    windowMs,
    maxRequests,
    keyPrefix,
    maxBuckets = 5000,
    ipBackstopMax = Math.max(maxRequests * 10, 600),
  } = options;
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

  const consumeBucket = (key: string, limit: number, now: number): { allowed: boolean; remaining: number; resetAt: number } => {
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      if (buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
      bucket = { count: 0, resetAt: now + windowMs };
    }

    bucket.count += 1;
    buckets.delete(key);
    buckets.set(key, bucket);

    return {
      allowed: bucket.count <= limit,
      remaining: Math.max(0, limit - bucket.count),
      resetAt: bucket.resetAt,
    };
  };

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const authUser = (req as AuthenticatedRequest).user?.id;
    const rawIp = (req.ip || req.socket?.remoteAddress || 'unknown').trim();
    const ip = rawIp.startsWith('::ffff:') ? rawIp.slice(7) : rawIp;

    const primaryKey = `${keyPrefix}:${authUser ? `u:${authUser}` : `ip:${ip}`}`;
    const primary = consumeBucket(primaryKey, maxRequests, now);

    let effectiveAllowed = primary.allowed;
    let effectiveRemaining = primary.remaining;
    let effectiveResetAt = primary.resetAt;
    let effectiveLimit = maxRequests;

    if (authUser) {
      const backstop = consumeBucket(`${keyPrefix}:ip_backstop:${ip}`, ipBackstopMax, now);
      if (!backstop.allowed) {
        effectiveAllowed = false;
        effectiveRemaining = 0;
        effectiveResetAt = backstop.resetAt;
        effectiveLimit = ipBackstopMax;
      }
    }

    res.setHeader('X-RateLimit-Limit', String(effectiveLimit));
    res.setHeader('X-RateLimit-Remaining', String(effectiveRemaining));

    if (!effectiveAllowed) {
      const retryAfterSec = Math.max(1, Math.ceil((effectiveResetAt - now) / 1000));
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
