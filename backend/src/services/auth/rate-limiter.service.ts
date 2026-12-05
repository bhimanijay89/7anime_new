import crypto from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { config } from '../../config/env.js';

export type AuthRateLimitAction = 'login' | 'signup' | 'recovery' | 'otp';

export interface RateLimitConsumeResult {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  retryAfterSec: number;
  resetAtMs: number;
  degradedUnavailable?: boolean;
  source: 'redis' | 'memory' | 'fail_closed';
}

export interface RedisCommandClient {
  evalAtomicCounter: (key: string, windowMs: number) => Promise<{ count: number; ttlMs: number }>;
  peekCounter: (key: string) => Promise<{ count: number; ttlMs: number }>;
  deleteKey: (key: string) => Promise<void>;
}

const ATOMIC_FIXED_WINDOW_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local pttl = redis.call('PTTL', KEYS[1])
if pttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return {count, pttl}
`.trim();

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function createUpstashRestClient(restUrl?: string, restToken?: string): RedisCommandClient | null {
  const cleanUrl = (restUrl || '').replace(/^["']|["']$/g, '').trim().replace(/\/+$/, '');
  const cleanToken = (restToken || '').replace(/^["']|["']$/g, '').trim();
  if (!cleanUrl || !cleanToken) return null;

  const execCommand = async <T = unknown>(command: unknown[], timeoutMs = 3500): Promise<T> => {
    const res = await fetch(cleanUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Upstash Redis HTTP ${res.status}`);
    }

    const json = (await res.json()) as { result?: T; error?: string };
    if (json?.error) {
      throw new Error(`Upstash Redis error: ${json.error}`);
    }
    return json.result as T;
  };

  return {
    async evalAtomicCounter(key: string, windowMs: number) {
      const result = await execCommand<[number | string, number | string]>([
        'EVAL',
        ATOMIC_FIXED_WINDOW_LUA,
        1,
        key,
        windowMs,
      ]);
      const count = Array.isArray(result) ? Number(result[0]) : 1;
      const ttlMs = Array.isArray(result) ? Math.max(1000, Number(result[1])) : windowMs;
      return {
        count: Number.isFinite(count) && count > 0 ? count : 1,
        ttlMs: Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : windowMs,
      };
    },
    async peekCounter(key: string) {
      const res = await fetch(`${cleanUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify([
          ['GET', key],
          ['PTTL', key],
        ]),
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) {
        throw new Error(`Upstash Redis pipeline HTTP ${res.status}`);
      }
      const json = (await res.json()) as Array<{ result?: unknown; error?: string }>;
      const rawCount = json?.[0]?.result;
      const rawTtl = json?.[1]?.result;
      const count = rawCount !== null && rawCount !== undefined ? Number(rawCount) : 0;
      const ttlMs = rawTtl !== null && rawTtl !== undefined ? Number(rawTtl) : -1;
      return {
        count: Number.isFinite(count) && count > 0 ? count : 0,
        ttlMs: Number.isFinite(ttlMs) ? ttlMs : -1,
      };
    },
    async deleteKey(key: string) {
      await execCommand(['DEL', key]);
    },
  };
}

/**
 * Extracts canonical client IP strictly from Express's proxy-verified `req.ip`
 * (honoring `app.set('trust proxy', 1)` in server.ts rather than trusting raw spoofing headers).
 */
export function getTrustedClientIp(req: Request): string {
  const candidate = (req.ip || req.socket?.remoteAddress || 'unknown').trim();
  if (!candidate) return 'unknown';
  return candidate.startsWith('::ffff:') ? candidate.slice(7) : candidate;
}

/**
 * Normalizes and hashes an account identifier (email) so raw PII never appears in Redis keys.
 */
export function hashIdentifierForRateLimit(rawIdentifier: string): string {
  const normalized = rawIdentifier.trim().toLowerCase();
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 32);
}

export interface AuthRateLimitPolicyConfig {
  loginWindowMs: number;
  loginIpMax: number;
  loginFailWindowMs: number;
  loginFailAccountMax: number;
  loginFailIpMax: number;
  signupWindowMs: number;
  signupIpMax: number;
  signupAccountMax: number;
  recoveryWindowMs: number;
  recoveryIpMax: number;
  recoveryAccountMax: number;
  otpWindowMs: number;
  otpIpMax: number;
  otpAccountMax: number;
  oauthWindowMs: number;
  oauthIpMax: number;
  usernameWindowMs: number;
  usernameIpMax: number;
  failClosedInProd: boolean;
}

export function loadAuthRateLimitPolicyConfig(): AuthRateLimitPolicyConfig {
  return {
    loginWindowMs: parsePositiveIntEnv('AUTH_RL_LOGIN_WINDOW_MS', 15 * 60_000),
    loginIpMax: parsePositiveIntEnv('AUTH_RL_LOGIN_IP_MAX', 15),
    loginFailWindowMs: parsePositiveIntEnv('AUTH_RL_LOGIN_FAIL_WINDOW_MS', 15 * 60_000),
    loginFailAccountMax: parsePositiveIntEnv('AUTH_RL_LOGIN_FAIL_ACCOUNT_MAX', 5),
    loginFailIpMax: parsePositiveIntEnv('AUTH_RL_LOGIN_FAIL_IP_MAX', 20),
    signupWindowMs: parsePositiveIntEnv('AUTH_RL_SIGNUP_WINDOW_MS', 15 * 60_000),
    signupIpMax: parsePositiveIntEnv('AUTH_RL_SIGNUP_IP_MAX', 5),
    signupAccountMax: parsePositiveIntEnv('AUTH_RL_SIGNUP_EMAIL_MAX', 3),
    recoveryWindowMs: parsePositiveIntEnv('AUTH_RL_RECOVERY_WINDOW_MS', 15 * 60_000),
    recoveryIpMax: parsePositiveIntEnv('AUTH_RL_RECOVERY_IP_MAX', 5),
    recoveryAccountMax: parsePositiveIntEnv('AUTH_RL_RECOVERY_EMAIL_MAX', 3),
    otpWindowMs: parsePositiveIntEnv('AUTH_RL_OTP_WINDOW_MS', 15 * 60_000),
    otpIpMax: parsePositiveIntEnv('AUTH_RL_OTP_IP_MAX', 10),
    otpAccountMax: parsePositiveIntEnv('AUTH_RL_OTP_EMAIL_MAX', 5),
    oauthWindowMs: parsePositiveIntEnv('AUTH_RL_OAUTH_WINDOW_MS', 60_000),
    oauthIpMax: parsePositiveIntEnv('AUTH_RL_OAUTH_IP_MAX', 20),
    usernameWindowMs: parsePositiveIntEnv('AUTH_RL_USERNAME_WINDOW_MS', 60_000),
    usernameIpMax: parsePositiveIntEnv('AUTH_RL_USERNAME_IP_MAX', 30),
    failClosedInProd: process.env.AUTH_RATE_LIMIT_FAIL_CLOSED !== 'false',
  };
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

export class DistributedAuthRateLimiter {
  private readonly redisClient: RedisCommandClient | null;
  private readonly policy: AuthRateLimitPolicyConfig;
  private readonly memoryBuckets = new Map<string, MemoryBucket>();
  private readonly isProdFn: () => boolean;

  constructor(options?: {
    redisClient?: RedisCommandClient | null;
    policy?: Partial<AuthRateLimitPolicyConfig>;
    isProduction?: () => boolean;
  }) {
    this.redisClient =
      options && 'redisClient' in options
        ? (options.redisClient ?? null)
        : createUpstashRestClient(config.upstashRedisRestUrl, config.upstashRedisRestToken);
    this.policy = {
      ...loadAuthRateLimitPolicyConfig(),
      ...(options?.policy ?? {}),
    };
    this.isProdFn = options?.isProduction ?? (() => config.nodeEnv === 'production');
  }

  public getPolicyConfig(): AuthRateLimitPolicyConfig {
    return this.policy;
  }

  private consumeMemory(key: string, max: number, windowMs: number): RateLimitConsumeResult {
    const now = Date.now();
    if (this.memoryBuckets.size > 10_000) {
      for (const [k, b] of this.memoryBuckets.entries()) {
        if (now >= b.resetAt) this.memoryBuckets.delete(k);
      }
    }
    let bucket = this.memoryBuckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
    }
    bucket.count += 1;
    this.memoryBuckets.set(key, bucket);

    const remaining = Math.max(0, max - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return {
      allowed: bucket.count <= max,
      count: bucket.count,
      limit: max,
      remaining,
      retryAfterSec,
      resetAtMs: bucket.resetAt,
      source: 'memory',
    };
  }

  private peekMemory(key: string, max: number): RateLimitConsumeResult {
    const now = Date.now();
    const bucket = this.memoryBuckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      this.memoryBuckets.delete(key);
      return {
        allowed: true,
        count: 0,
        limit: max,
        remaining: max,
        retryAfterSec: 0,
        resetAtMs: now,
        source: 'memory',
      };
    }
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return {
      allowed: bucket.count < max,
      count: bucket.count,
      limit: max,
      remaining: Math.max(0, max - bucket.count),
      retryAfterSec,
      resetAtMs: bucket.resetAt,
      source: 'memory',
    };
  }

  private failSafeResult(max: number, key: string, windowMs: number): RateLimitConsumeResult {
    if (this.isProdFn() && this.policy.failClosedInProd) {
      return {
        allowed: false,
        count: max,
        limit: max,
        remaining: 0,
        retryAfterSec: 30,
        resetAtMs: Date.now() + 30_000,
        degradedUnavailable: true,
        source: 'fail_closed',
      };
    }
    // Strict emergency bounded fallback (at most 50% of normal allowance)
    const strictEmergencyMax = Math.max(1, Math.floor(max / 2));
    return this.consumeMemory(key, strictEmergencyMax, windowMs);
  }

  public async consumeLimit(key: string, max: number, windowMs: number): Promise<RateLimitConsumeResult> {
    if (this.redisClient) {
      try {
        const { count, ttlMs } = await this.redisClient.evalAtomicCounter(key, windowMs);
        const now = Date.now();
        return {
          allowed: count <= max,
          count,
          limit: max,
          remaining: Math.max(0, max - count),
          retryAfterSec: Math.max(1, Math.ceil(ttlMs / 1000)),
          resetAtMs: now + ttlMs,
          source: 'redis',
        };
      } catch (err) {
        console.error('[AuthRateLimiter] Redis consume failed:', (err as Error).message);
        return this.failSafeResult(max, key, windowMs);
      }
    }

    if (this.isProdFn()) {
      console.error('[AuthRateLimiter] Upstash Redis not configured in production.');
      return this.failSafeResult(max, key, windowMs);
    }

    return this.consumeMemory(key, max, windowMs);
  }

  public async peekLimit(key: string, max: number): Promise<RateLimitConsumeResult> {
    if (this.redisClient) {
      try {
        const { count, ttlMs } = await this.redisClient.peekCounter(key);
        const now = Date.now();
        const effectiveTtl = ttlMs > 0 ? ttlMs : 0;
        return {
          allowed: count < max,
          count,
          limit: max,
          remaining: Math.max(0, max - count),
          retryAfterSec: effectiveTtl > 0 ? Math.max(1, Math.ceil(effectiveTtl / 1000)) : 0,
          resetAtMs: now + effectiveTtl,
          source: 'redis',
        };
      } catch (err) {
        console.error('[AuthRateLimiter] Redis peek failed:', (err as Error).message);
        if (this.isProdFn() && this.policy.failClosedInProd) {
          return {
            allowed: false,
            count: max,
            limit: max,
            remaining: 0,
            retryAfterSec: 30,
            resetAtMs: Date.now() + 30_000,
            degradedUnavailable: true,
            source: 'fail_closed',
          };
        }
      }
    } else if (this.isProdFn() && this.policy.failClosedInProd) {
      return {
        allowed: false,
        count: max,
        limit: max,
        remaining: 0,
        retryAfterSec: 30,
        resetAtMs: Date.now() + 30_000,
        degradedUnavailable: true,
        source: 'fail_closed',
      };
    }

    return this.peekMemory(key, max);
  }

  public async clearKey(key: string): Promise<void> {
    this.memoryBuckets.delete(key);
    if (this.redisClient) {
      try {
        await this.redisClient.deleteKey(key);
      } catch (err) {
        console.warn('[AuthRateLimiter] Failed to clear key:', (err as Error).message);
      }
    }
  }

  /**
   * Evaluates pre-request distributed limits for `login`, `signup`, `recovery`, and `otp`.
   */
  public async checkAuthAction(
    action: AuthRateLimitAction,
    ip: string,
    normalizedEmail?: string
  ): Promise<RateLimitConsumeResult> {
    const emailHash = normalizedEmail ? hashIdentifierForRateLimit(normalizedEmail) : null;

    if (action === 'login') {
      if (emailHash) {
        const failPairPeek = await this.peekLimit(
          `auth:rl:login:fail:ip_acct:${ip}:${emailHash}`,
          this.policy.loginFailAccountMax
        );
        if (!failPairPeek.allowed) {
          return failPairPeek;
        }
      }

      const failIpPeek = await this.peekLimit(
        `auth:rl:login:fail:ip:${ip}`,
        this.policy.loginFailIpMax
      );
      if (!failIpPeek.allowed) {
        return failIpPeek;
      }

      return this.consumeLimit(
        `auth:rl:login:ip:${ip}`,
        this.policy.loginIpMax,
        this.policy.loginWindowMs
      );
    }

    if (action === 'signup') {
      const ipRes = await this.consumeLimit(
        `auth:rl:signup:ip:${ip}`,
        this.policy.signupIpMax,
        this.policy.signupWindowMs
      );
      if (!ipRes.allowed) return ipRes;

      if (emailHash) {
        return this.consumeLimit(
          `auth:rl:signup:ip_acct:${ip}:${emailHash}`,
          this.policy.signupAccountMax,
          this.policy.signupWindowMs
        );
      }
      return ipRes;
    }

    if (action === 'recovery') {
      const ipRes = await this.consumeLimit(
        `auth:rl:recovery:ip:${ip}`,
        this.policy.recoveryIpMax,
        this.policy.recoveryWindowMs
      );
      if (!ipRes.allowed) return ipRes;

      if (emailHash) {
        return this.consumeLimit(
          `auth:rl:recovery:ip_acct:${ip}:${emailHash}`,
          this.policy.recoveryAccountMax,
          this.policy.recoveryWindowMs
        );
      }
      return ipRes;
    }

    // otp
    const ipRes = await this.consumeLimit(
      `auth:rl:otp:ip:${ip}`,
      this.policy.otpIpMax,
      this.policy.otpWindowMs
    );
    if (!ipRes.allowed) return ipRes;

    if (emailHash) {
      return this.consumeLimit(
        `auth:rl:otp:ip_acct:${ip}:${emailHash}`,
        this.policy.otpAccountMax,
        this.policy.otpWindowMs
      );
    }
    return ipRes;
  }

  /**
   * Records failed or successful credential outcomes without ever accepting/storing passwords.
   */
  public async recordLoginOutcome(
    outcome: 'failure' | 'success',
    ip: string,
    normalizedEmail?: string
  ): Promise<RateLimitConsumeResult> {
    const emailHash = normalizedEmail ? hashIdentifierForRateLimit(normalizedEmail) : null;

    if (outcome === 'success') {
      if (emailHash) {
        await this.clearKey(`auth:rl:login:fail:ip_acct:${ip}:${emailHash}`);
      }
      return {
        allowed: true,
        count: 0,
        limit: this.policy.loginFailAccountMax,
        remaining: this.policy.loginFailAccountMax,
        retryAfterSec: 0,
        resetAtMs: Date.now(),
        source: this.redisClient ? 'redis' : 'memory',
      };
    }

    const ipFail = await this.consumeLimit(
      `auth:rl:login:fail:ip:${ip}`,
      this.policy.loginFailIpMax,
      this.policy.loginFailWindowMs
    );
    if (emailHash) {
      const pairFail = await this.consumeLimit(
        `auth:rl:login:fail:ip_acct:${ip}:${emailHash}`,
        this.policy.loginFailAccountMax,
        this.policy.loginFailWindowMs
      );
      if (!pairFail.allowed) return pairFail;
      return ipFail.allowed ? pairFail : ipFail;
    }
    return ipFail;
  }

  /**
   * Creates an Express middleware enforcing distributed Redis rate limiting per IP + optional email body field.
   */
  public createMiddleware(options: {
    keyPrefix: string;
    maxRequests: number;
    windowMs: number;
    emailBodyField?: string;
    message?: string;
  }): RequestHandler {
    return async (req: Request, res: Response, next: NextFunction) => {
      const ip = getTrustedClientIp(req);
      const ipResult = await this.consumeLimit(
        `${options.keyPrefix}:ip:${ip}`,
        options.maxRequests,
        options.windowMs
      );

      let result = ipResult;
      if (ipResult.allowed && options.emailBodyField && req.body && typeof req.body[options.emailBodyField] === 'string') {
        const cleanEmail = req.body[options.emailBodyField].trim().toLowerCase();
        if (cleanEmail) {
          const emailHash = hashIdentifierForRateLimit(cleanEmail);
          result = await this.consumeLimit(
            `${options.keyPrefix}:ip_acct:${ip}:${emailHash}`,
            Math.max(1, Math.min(options.maxRequests, this.policy.recoveryAccountMax)),
            options.windowMs
          );
        }
      }

      res.setHeader('X-RateLimit-Limit', String(result.limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAtMs / 1000)));

      if (result.degradedUnavailable) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        return res.status(503).json({
          success: false,
          errorCode: 'RATE_LIMITER_UNAVAILABLE',
          retryAfterSec: result.retryAfterSec,
          error: 'Authentication protection is temporarily unavailable. Please wait a moment and try again.',
        });
      }

      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        return res.status(429).json({
          success: false,
          errorCode: 'RATE_LIMITED',
          retryAfterSec: result.retryAfterSec,
          error:
            options.message ||
            `Too many requests. Please wait ${result.retryAfterSec} seconds and try again.`,
        });
      }

      next();
    };
  }
}

export const authRateLimiter = new DistributedAuthRateLimiter();
