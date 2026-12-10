import { config } from '../../config/env.js';
import { MemoryCacheService } from './memory-cache.service.js';

export const FOUR_DAYS_SECONDS = 4 * 24 * 60 * 60; // 345,600 seconds (4 days)
export const SEVEN_DAYS_SECONDS = 7 * 24 * 60 * 60; // 604,800 seconds (legacy 7 days alias)
export const NEGATIVE_CACHE_SECONDS = 24 * 60 * 60; // 24 hours for confirmed missing records

export interface CacheEnvelope<T> {
  data: T;
  cachedAt: number;
  source?: string;
  ttlSeconds: number;
}

/**
 * Global Shared Redis Cache Service:
 * - Shared across all users (single source of truth for public anime metadata).
 * - Tier 1: Upstash Redis over REST (Persistent, Distributed)
 * - Tier 2: In-Memory Cache (Zero-latency fallback when Redis is unconfigured or unreachable)
 * - In-flight request deduplication (cache stampede prevention).
 */
const REDIS_COOLDOWN_MS = 60_000;

export class RedisCacheService {
  private memoryFallback: MemoryCacheService;
  private isConfigured: boolean;
  private restUrl?: string;
  private restToken?: string;
  private inFlightRequests: Map<string, Promise<any>> = new Map();
  private redisCooldownUntil = 0;

  constructor() {
    this.restUrl = (config.upstashRedisRestUrl || '').replace(/^["']|["']$/g, '').trim();
    this.restToken = (config.upstashRedisRestToken || '').replace(/^["']|["']$/g, '').trim();
    this.isConfigured = Boolean(this.restUrl && this.restToken);
    this.memoryFallback = new MemoryCacheService(FOUR_DAYS_SECONDS * 1000, 2500);
  }

  private canCallRedis(): boolean {
    return (
      this.isConfigured &&
      Boolean(this.restUrl) &&
      Boolean(this.restToken) &&
      Date.now() >= this.redisCooldownUntil
    );
  }

  private tripRedisCooldown(reason: string): void {
    this.redisCooldownUntil = Date.now() + REDIS_COOLDOWN_MS;
    console.warn(`[RedisCacheService] Upstash Redis paused for ${REDIS_COOLDOWN_MS / 1000}s (${reason}); serving from L1 memory cache.`);
  }

  /**
   * Retrieves an item from L1 memory cache first, then Upstash Redis, warming L1 on hit.
   */
  public async get<T>(key: string): Promise<T | null> {
    const l1 = this.memoryFallback.get<T>(key);
    if (l1 !== null) {
      return l1;
    }

    if (this.canCallRedis()) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);

        const res = await fetch(`${this.restUrl}/get/${encodeURIComponent(key)}`, {
          headers: {
            Authorization: `Bearer ${this.restToken}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (res.ok) {
          const json = (await res.json()) as any;
          if (json && json.result !== null && json.result !== undefined) {
            let parsed: T;
            try {
              parsed = typeof json.result === 'string' ? (JSON.parse(json.result) as T) : (json.result as T);
            } catch {
              parsed = json.result as T;
            }
            // Warm L1 cache with bounded TTL (15m) so hot keys stay zero-latency
            this.memoryFallback.set(key, parsed, 15 * 60 * 1000);
            return parsed;
          }
          return null;
        }
        if (res.status >= 500 || res.status === 429) {
          this.tripRedisCooldown(`HTTP ${res.status}`);
        }
      } catch (err) {
        this.tripRedisCooldown((err as Error).message || 'network error');
      }
    }

    return null;
  }

  /**
   * Stores an item in local L1 memory cache and Upstash Redis via POST command body.
   * Default TTL is 7 days (604,800 seconds).
   */
  public async set<T>(key: string, value: T, ttlSeconds: number = FOUR_DAYS_SECONDS): Promise<boolean> {
    // Always store in memory fallback
    this.memoryFallback.set(key, value, ttlSeconds * 1000);

    if (this.canCallRedis()) {
      try {
        const payload = typeof value === 'object' ? JSON.stringify(value) : String(value);
        const command = ttlSeconds > 0 ? ['SET', key, payload, 'EX', ttlSeconds] : ['SET', key, payload];
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3500);

        const res = await fetch(`${this.restUrl}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.restToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(command),
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (res.ok) {
          const json = (await res.json()) as any;
          return json?.result === 'OK';
        }
        if (res.status >= 500 || res.status === 429) {
          this.tripRedisCooldown(`SET HTTP ${res.status}`);
        }
      } catch (err) {
        this.tripRedisCooldown(`SET ${(err as Error).message || 'network error'}`);
      }
    }

    return true;
  }

  /**
   * Cache-aside with In-Flight Request Deduplication (prevents cache stampede).
   */
  public async getOrSet<T>(
    key: string,
    fetchFn: () => Promise<T>,
    ttlSeconds: number = FOUR_DAYS_SECONDS
  ): Promise<T> {
    // 1. Fast synchronous L1 hit check
    const l1 = this.memoryFallback.get<T>(key);
    if (l1 !== null && l1 !== undefined) {
      return l1;
    }

    // 2. Coalesce concurrent requests BEFORE async Redis I/O to prevent stampedes
    const inFlight = this.inFlightRequests.get(key);
    if (inFlight) {
      return inFlight as Promise<T>;
    }

    // 3. Check Redis once, then execute fetch and broadcast to all concurrent callers
    const fetchPromise = (async (): Promise<T> => {
      try {
        const cached = await this.get<T>(key);
        if (cached !== null && cached !== undefined) {
          return cached;
        }

        const result = await fetchFn();
        if (result !== null && result !== undefined) {
          await this.set(key, result, ttlSeconds);
        }
        return result;
      } finally {
        this.inFlightRequests.delete(key);
      }
    })();

    this.inFlightRequests.set(key, fetchPromise);
    return fetchPromise;
  }

  /**
   * Deletes a key from Redis and local memory.
   */
  public async del(key: string): Promise<boolean> {
    this.memoryFallback.delete(key);

    if (this.isConfigured && this.restUrl && this.restToken) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);

        const res = await fetch(`${this.restUrl}/del/${encodeURIComponent(key)}`, {
          headers: {
            Authorization: `Bearer ${this.restToken}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (res.ok) {
          const json = (await res.json()) as any;
          return Boolean(json?.result && json.result > 0);
        }
      } catch (err) {
        console.warn(`[RedisCacheService] Redis DEL failed for key "${key}":`, (err as Error).message);
      }
    }

    return true;
  }

  /**
   * Alias for del(key) to conform with standard Cache / Map interface conventions
   * and prevent runtime TypeErrors if delete() is invoked.
   */
  public async delete(key: string): Promise<boolean> {
    return this.del(key);
  }

  /**
   * Checks if key exists in memory or Redis.
   */
  public async exists(key: string): Promise<boolean> {
    const memoryHit = this.memoryFallback.has(key);
    if (memoryHit) return true;

    if (this.isConfigured && this.restUrl && this.restToken) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);

        const res = await fetch(`${this.restUrl}/exists/${encodeURIComponent(key)}`, {
          headers: {
            Authorization: `Bearer ${this.restToken}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (res.ok) {
          const json = (await res.json()) as any;
          return json?.result === 1;
        }
      } catch {
        return false;
      }
    }

    return false;
  }

  /**
   * Deletes all keys matching a given prefix from local memory and Redis.
   */
  public async delByPrefix(prefix: string): Promise<number> {
    const memoryDeleted = this.memoryFallback.deleteByPrefix(prefix);

    if (this.isConfigured && this.restUrl && this.restToken) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);

        // Fetch keys matching prefix
        const keysRes = await fetch(`${this.restUrl}/keys/${encodeURIComponent(prefix + '*')}`, {
          headers: {
            Authorization: `Bearer ${this.restToken}`,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (keysRes.ok) {
          const keysJson = (await keysRes.json()) as any;
          const matchingKeys = Array.isArray(keysJson?.result) ? keysJson.result : [];

          if (matchingKeys.length > 0) {
            // Delete matching keys in Redis
            const delController = new AbortController();
            const delTimeout = setTimeout(() => delController.abort(), 4000);
            await fetch(`${this.restUrl}/del/${matchingKeys.map((k: string) => encodeURIComponent(k)).join('/')}`, {
              headers: {
                Authorization: `Bearer ${this.restToken}`,
                Accept: 'application/json',
              },
              signal: delController.signal,
            });
            clearTimeout(delTimeout);
            return Math.max(memoryDeleted, matchingKeys.length);
          }
        }
      } catch (err) {
        console.warn(`[RedisCacheService] Redis delByPrefix failed for "${prefix}":`, (err as Error).message);
      }
    }

    return memoryDeleted;
  }

  /**
   * Health status of cache service.
   */
  public async getHealth(): Promise<{ redis: 'connected' | 'disconnected' | 'disabled'; memoryEntries: number }> {
    if (!this.isConfigured) {
      return { redis: 'disabled', memoryEntries: this.memoryFallback.getStats().size };
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${this.restUrl}/ping`, {
        headers: { Authorization: `Bearer ${this.restToken}` },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (res.ok) {
        const json = (await res.json()) as any;
        const isOk = json?.result === 'PONG' || json?.result === 'OK';
        return {
          redis: isOk ? 'connected' : 'disconnected',
          memoryEntries: this.memoryFallback.getStats().size,
        };
      }
      return { redis: 'disconnected', memoryEntries: this.memoryFallback.getStats().size };
    } catch {
      return { redis: 'disconnected', memoryEntries: this.memoryFallback.getStats().size };
    }
  }
}

export const redisCache = new RedisCacheService();
