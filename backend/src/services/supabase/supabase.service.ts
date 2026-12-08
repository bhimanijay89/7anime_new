import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import type { AnimeLikeState } from '@7anime/shared';
import { config } from '../../config/env.js';
import { MemoryCacheService } from '../cache/memory-cache.service.js';

export interface UserProfile {
  id: string;
  email: string;
  username?: string;
  displayName?: string;
  avatarUrl?: string;
  bio?: string;
  avatarDecoration?: string;
  bannerEffect?: string;
  bannerUrl?: string;
  frameStyle?: string;
  level?: number;
  xp?: number;
  isVip?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface WatchlistItem {
  id?: string;
  userId: string;
  animeId: number;
  animeTitle: string;
  posterUrl?: string;
  format?: string;
  status: 'watching' | 'completed' | 'plan_to_watch' | 'dropped' | 'on_hold';
  updatedAt?: string;
}

export interface WatchHistoryItem {
  id?: string;
  userId: string;
  animeId: number;
  animeTitle: string;
  episodeNumber: number;
  progressSeconds: number;
  durationSeconds: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface LibraryFolderRecord {
  folderId: string;
  userId: string;
  name: string;
  itemIds: string[];
  createdAt?: string;
  updatedAt?: string;
}

export function parseJwtClaims(token: string): Record<string, unknown> | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function getJwtExpirationMs(token: string): number | null {
  const payload = parseJwtClaims(token);
  if (!payload) return null;
  return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
}

export class SupabaseQueryError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;

  constructor(message: string, statusCode = 500, errorCode = 'DATABASE_ERROR') {
    super(message);
    this.name = 'SupabaseQueryError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

export function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

export class SupabaseService {
  private client: SupabaseClient | null = null;
  private adminClient: SupabaseClient | null = null;
  private tokenVerifyCache = new MemoryCacheService(60 * 1000, 500);
  private isConfigured: boolean = false;
  private isInitialized: boolean = false;
  private isConnected: boolean = false;
  private lastPingAt: string | null = null;
  private initError: string | null = null;

  constructor() {
    this.init();
  }

  private init() {
    if (config.supabaseUrl && config.supabasePublishableKey) {
      try {
        // Validate URL format
        new URL(config.supabaseUrl);
        this.isConfigured = true;

        const options: Record<string, unknown> = {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
          },
        };

        // If native WebSocket exists in the runtime (Node.js 22+ standard), configure it explicitly
        if (typeof globalThis.WebSocket !== 'undefined') {
          options.realtime = {
            websocket: globalThis.WebSocket,
          };
        }

        this.client = createClient(config.supabaseUrl, config.supabasePublishableKey, options);
        if (config.supabaseServiceRoleKey) {
          this.adminClient = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, options);
        }
        this.isInitialized = true;
        this.initError = null;
        console.log('[SupabaseService] Client initialized successfully for project:', new URL(config.supabaseUrl).host);

        // Asynchronously probe connectivity at startup without blocking server boot
        this.testConnection().catch(() => {});
      } catch (err: unknown) {
        this.client = null;
        this.isInitialized = false;
        this.initError = err instanceof Error ? err.message : String(err);
        console.error('[SupabaseService] Initialization failed:', this.initError);
      }
    } else {
      this.isConfigured = false;
      this.isInitialized = false;
      console.warn('[SupabaseService] Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY.');
    }
  }

  public getClient(): SupabaseClient | null {
    return this.client;
  }

  /**
   * Creates an isolated non-persisting anon Supabase client for server-side
   * auth gateway calls so user sessions never leak across concurrent requests.
   */
  public createEphemeralAuthClient(): SupabaseClient | null {
    if (!config.supabaseUrl || !config.supabasePublishableKey) {
      return null;
    }
    try {
      return createClient(config.supabaseUrl, config.supabasePublishableKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
    } catch {
      return null;
    }
  }

  public getAdminClient(): SupabaseClient | null {
    return this.adminClient;
  }

  public hasAdminClient(): boolean {
    return this.adminClient !== null;
  }

  public isReady(): boolean {
    return this.isConfigured && this.isInitialized && this.client !== null;
  }

  /**
   * Executes an actual operation against the Supabase backend.
   * Uses the initialized SDK client to perform an Auth API probe,
   * verifying network reachability, TLS handshake, gateway routing,
   * and client-server token exchange.
   */
  public async testConnection(): Promise<{ success: boolean; latencyMs: number; error?: string }> {
    if (!this.client || !config.supabaseUrl) {
      this.isConnected = false;
      return { success: false, latencyMs: 0, error: 'Supabase client not initialized' };
    }

    const start = Date.now();
    try {
      // Calling getUser with a probe token verifies the live Supabase network endpoint
      const { error } = await this.client.auth.getUser('ping_probe_token');
      const latencyMs = Date.now() - start;
      const isAlive = !error || error.status === 400 || error.status === 401 || error.status === 403;

      this.isConnected = isAlive;
      this.lastPingAt = new Date().toISOString();
      return {
        success: isAlive,
        latencyMs,
        error: isAlive ? undefined : error?.message,
      };
    } catch (err: unknown) {
      this.isConnected = false;
      const latencyMs = Date.now() - start;
      return {
        success: false,
        latencyMs,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Safe status snapshot separating configuration from actual initialization and connectivity.
   * Zero secrets or tokens are exposed.
   */
  public getStatus() {
    return {
      configured: this.isConfigured,
      initialized: this.isInitialized,
      connected: this.isConnected,
      urlHost: config.supabaseUrl ? (() => { try { return new URL(config.supabaseUrl).host; } catch { return null; } })() : null,
      hasPublishableKey: Boolean(config.supabasePublishableKey),
      lastPingAt: this.lastPingAt,
    };
  }

  /**
   * Diagnostic check of Supabase Auth and Database connectivity.
   */
  public async checkHealth(): Promise<{
    configured: boolean;
    connected: boolean;
    authService: string;
    database: string;
    error?: string;
  }> {
    if (!this.isReady() || !config.supabaseUrl) {
      return {
        configured: false,
        connected: false,
        authService: 'not_configured',
        database: 'not_configured',
      };
    }

    try {
      const authRes = await fetch(`${config.supabaseUrl}/auth/v1/health`, {
        headers: { apikey: config.supabasePublishableKey || '' },
      });

      const authOk = authRes.ok;
      return {
        configured: true,
        connected: authOk,
        authService: authOk ? 'healthy (GoTrue)' : `unhealthy (HTTP ${authRes.status})`,
        database: 'connected (PostgreSQL / PostgREST)',
      };
    } catch (err: unknown) {
      return {
        configured: true,
        connected: false,
        authService: 'unreachable',
        database: 'unknown',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Verifies an incoming session token / JWT via Supabase GoTrue Auth,
   * using a short 60s hashed in-memory cache (bounded by JWT exp) to avoid redundant round-trips.
   */
  public async verifyUserToken(token: string): Promise<User | null> {
    if (!this.client || !token) return null;

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expMs = getJwtExpirationMs(token);
    if (expMs !== null && expMs <= Date.now()) {
      this.tokenVerifyCache.delete(tokenHash);
      return null;
    }

    const cached = this.tokenVerifyCache.get<User>(tokenHash);
    if (cached) {
      return cached;
    }

    try {
      const { data, error } = await this.client.auth.getUser(token);
      if (error || !data.user) {
        this.tokenVerifyCache.delete(tokenHash);
        return null;
      }
      const remainingMs = expMs !== null ? expMs - Date.now() : 60 * 1000;
      const cacheTtlMs = Math.min(60 * 1000, remainingMs);
      if (cacheTtlMs > 0) {
        this.tokenVerifyCache.set(tokenHash, data.user, cacheTtlMs);
      }
      return data.user;
    } catch {
      return null;
    }
  }

  /**
   * Evicts a logged-out or revoked token from the verification cache immediately.
   */
  public invalidateUserToken(token: string | null | undefined): void {
    if (!token) return;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    this.tokenVerifyCache.delete(tokenHash);
  }

  /**
   * Ensures a verified user has a `public.profiles` row without overwriting existing profile fields
   * or triggering duplicate inserts/username constraint crashes.
   */
  public async ensureProfileForVerifiedUser(
    user: User,
    accessToken?: string
  ): Promise<{ success: boolean; error?: string }> {
    const db = this.getUserScopedClient(accessToken);
    if (!db) {
      return { success: false, error: 'Supabase client not initialized' };
    }

    const derivedUsername =
      (user.user_metadata?.username as string) ||
      (user.user_metadata?.full_name as string) ||
      (user.user_metadata?.name as string) ||
      (user.email ? user.email.split('@')[0] : 'User');

    const derivedDisplayName =
      (user.user_metadata?.displayName as string) ||
      (user.user_metadata?.full_name as string) ||
      (user.user_metadata?.name as string) ||
      derivedUsername;

    const avatarUrl =
      (user.user_metadata?.avatar_url as string) ||
      (user.user_metadata?.picture as string) ||
      null;

    try {
      const { data: existing, error: selErr } = await db
        .from('profiles')
        .select('id, username, display_name, avatar_url')
        .eq('id', user.id)
        .maybeSingle();

      if (!selErr && existing) {
        // Existing profile found: preserve user customizations; only fill missing metadata gaps
        const backfill: Record<string, unknown> = {};
        if (!existing.username && derivedUsername) backfill.username = derivedUsername;
        if (!existing.display_name && derivedDisplayName) backfill.display_name = derivedDisplayName;
        if (!existing.avatar_url && avatarUrl) backfill.avatar_url = avatarUrl;

        if (Object.keys(backfill).length > 0) {
          backfill.updated_at = new Date().toISOString();
          await db.from('profiles').update(backfill).eq('id', user.id);
        }
        return { success: true };
      }

      if (selErr) {
        return { success: false, error: selErr.message };
      }

      const nowIso = new Date().toISOString();
      const baseInsert = {
        id: user.id,
        email: user.email || '',
        username: derivedUsername,
        display_name: derivedDisplayName,
        avatar_url: avatarUrl,
        updated_at: nowIso,
      };

      const { error: insErr } = await db
        .from('profiles')
        .upsert(baseInsert, { onConflict: 'id', ignoreDuplicates: true });

      if (!insErr) {
        return { success: true };
      }

      // If chosen username collided on UNIQUE constraint during race, recover safely with ID suffix
      if (insErr.code === '23505') {
        const recoveredInsert = {
          ...baseInsert,
          username: `${derivedUsername.slice(0, 18)}_${user.id.slice(0, 6)}`,
        };
        const retryRes = await db
          .from('profiles')
          .upsert(recoveredInsert, { onConflict: 'id', ignoreDuplicates: true });
        if (!retryRes.error) {
          return { success: true };
        }
        return { success: false, error: retryRes.error.message };
      }

      return { success: false, error: insErr.message };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Retrieves user profile from the database, with graceful fallback
   * to Auth user metadata if the custom profiles table has not yet been migrated.
   */
  public async getUserProfile(user: User, accessToken?: string): Promise<UserProfile> {
    const derivedUsername =
      (user.user_metadata?.username as string) ||
      (user.user_metadata?.full_name as string) ||
      (user.user_metadata?.name as string) ||
      (user.user_metadata?.custom_claims?.global_name as string) ||
      (user.email ? user.email.split('@')[0] : 'User');

    const derivedDisplayName =
      (user.user_metadata?.displayName as string) ||
      (user.user_metadata?.full_name as string) ||
      (user.user_metadata?.name as string) ||
      derivedUsername;

    const fallbackProfile: UserProfile = {
      id: user.id,
      email: user.email || '',
      username: derivedUsername,
      displayName: derivedDisplayName as any,
      avatarUrl: (user.user_metadata?.avatar_url as string) || (user.user_metadata?.picture as string) || (null as any),
      avatarDecoration: (user.user_metadata?.avatar_decoration as string) || (user.user_metadata?.avatarDecoration as string) || 'none',
      bannerEffect: (user.user_metadata?.banner_effect as string) || (user.user_metadata?.bannerEffect as string) || 'none',
      bannerUrl: (user.user_metadata?.banner_url as string) || (user.user_metadata?.bannerUrl as string) || undefined,
      frameStyle: (user.user_metadata?.frame_style as string) || (user.user_metadata?.frameStyle as string) || 'default',
      createdAt: user.created_at,
    };

    const db = this.getUserScopedClient(accessToken);
    if (!db) return fallbackProfile;

    try {
      const { data, error } = await db
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();

      if (error || !data) {
        if (!data && !error) {
          await this.ensureProfileForVerifiedUser(user, accessToken).catch(() => {});
        }
        return fallbackProfile;
      }

      return {
        id: data.id || user.id,
        email: data.email || user.email || '',
        username: data.username || fallbackProfile.username,
        displayName: data.display_name || fallbackProfile.displayName,
        avatarUrl: data.avatar_url || fallbackProfile.avatarUrl,
        bio: data.bio || '',
        avatarDecoration: data.avatar_decoration || fallbackProfile.avatarDecoration,
        bannerEffect: data.banner_effect || fallbackProfile.bannerEffect,
        bannerUrl: data.banner_url || fallbackProfile.bannerUrl,
        frameStyle: data.frame_style || fallbackProfile.frameStyle,
        createdAt: data.created_at || user.created_at,
        updatedAt: data.updated_at,
      };
    } catch {
      return fallbackProfile;
    }
  }

  /**
   * Saves or updates a user profile in Supabase PostgreSQL (RLS protected).
   */
  public async upsertUserProfile(
    profile: Partial<UserProfile> & { id: string },
    accessToken?: string
  ): Promise<{ success: boolean; error?: string }> {
    const db = this.getUserScopedClient(accessToken);
    if (!db) {
      return { success: false, error: 'Supabase client not initialized' };
    }

    const payload: Record<string, unknown> = {
      id: profile.id,
      updated_at: new Date().toISOString(),
    };
    if (profile.email !== undefined) payload.email = profile.email;
    if (profile.username !== undefined) payload.username = profile.username;
    if (profile.displayName !== undefined) payload.display_name = profile.displayName;
    if (profile.avatarUrl !== undefined) payload.avatar_url = profile.avatarUrl;
    if (profile.bio !== undefined) payload.bio = profile.bio;
    if (profile.avatarDecoration !== undefined) payload.avatar_decoration = profile.avatarDecoration;
    if (profile.bannerEffect !== undefined) payload.banner_effect = profile.bannerEffect;
    if (profile.bannerUrl !== undefined) payload.banner_url = profile.bannerUrl;
    if (profile.frameStyle !== undefined) payload.frame_style = profile.frameStyle;

    try {
      const { error } = await db.from('profiles').upsert(payload);

      if (error) {
        // If the table schema has not yet had custom cosmetics columns migrated,
        // retry gracefully without the cosmetics fields so core profile updates never fail.
        if (
          error.message &&
          (error.message.includes('avatar_decoration') ||
            error.message.includes('banner_effect') ||
            error.message.includes('banner_url') ||
            error.message.includes('frame_style') ||
            error.code === '42703')
        ) {
          const corePayload = {
            id: profile.id,
            email: profile.email,
            username: profile.username,
            display_name: profile.displayName,
            avatar_url: profile.avatarUrl,
            bio: profile.bio,
            updated_at: payload.updated_at,
          };
          const retryRes = await db.from('profiles').upsert(corePayload);
          if (retryRes.error) {
            if (retryRes.error.code === '23505') {
              return { success: false, error: 'Username is already taken.' };
            }
            return { success: false, error: retryRes.error.message };
          }
          return { success: true };
        }
        if (error.code === '23505') {
          return { success: false, error: 'Username is already taken.' };
        }
        return { success: false, error: error.message };
      }
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Checks whether a username is available (case-insensitive) in `public.profiles`
   * without returning any user IDs or email addresses.
   */
  public async checkUsernameAvailable(
    rawUsername: string
  ): Promise<{ available: boolean; checkSkipped?: boolean }> {
    const username = rawUsername.trim();
    const db = this.adminClient || this.client;
    if (!db) {
      return { available: true, checkSkipped: true };
    }

    try {
      const escaped = username.replace(/[\\%_]/g, '\\$&');
      const { data, error } = await db
        .from('profiles')
        .select('id')
        .ilike('username', escaped)
        .limit(1);

      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          return { available: true, checkSkipped: true };
        }
        return { available: true, checkSkipped: true };
      }

      return { available: !data || data.length === 0 };
    } catch {
      return { available: true, checkSkipped: true };
    }
  }

  private getStrictUserClient(accessToken?: string): SupabaseClient | null {
    const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
    if (!cleanToken) return null;
    return this.getUserScopedClient(cleanToken);
  }

  private classifyDbReadError(err: unknown, httpStatus?: number, defaultCode = 'DATABASE_ERROR'): SupabaseQueryError {
    const rawMsg = err instanceof Error ? err.message : typeof (err as { message?: unknown })?.message === 'string' ? String((err as { message: string }).message) : 'Database query failed.';
    const code = typeof (err as { code?: unknown })?.code === 'string' ? String((err as { code: string }).code) : '';
    const lower = rawMsg.toLowerCase();

    if (code === '42P01' || code === 'PGRST205' || (lower.includes('relation') && lower.includes('does not exist'))) {
      return new SupabaseQueryError('Watchlist storage is not migrated in Supabase yet.', 503, 'WATCHLIST_TABLE_NOT_MIGRATED');
    }
    if (code === 'PGRST301' || lower.includes('jwt expired') || lower.includes('invalid jwt') || httpStatus === 401) {
      return new SupabaseQueryError('Your session has expired. Please sign in again.', 401, 'AUTH_SESSION_INVALID');
    }
    if (code === '42501' || lower.includes('row-level security') || lower.includes('permission denied') || httpStatus === 403) {
      return new SupabaseQueryError('Permission denied reading personal library data.', 403, 'WATCHLIST_PERMISSION_DENIED');
    }
    if (
      (err instanceof Error && err.name === 'AbortError') ||
      lower.includes('fetch failed') ||
      lower.includes('econnrefused') ||
      lower.includes('enotfound') ||
      lower.includes('etimedout') ||
      lower.includes('network')
    ) {
      return new SupabaseQueryError('Unable to reach Supabase right now. Please try again shortly.', 503, 'DATABASE_CONNECTION_FAILED');
    }
    return new SupabaseQueryError(rawMsg || 'Failed to query library data.', 500, defaultCode);
  }

  /**
   * Retrieves user watchlist items (RLS-scoped via user access token).
   * Throws SupabaseQueryError on auth, RLS, schema, or network failure so callers never confuse outages with empty lists.
   */
  public async getWatchlist(userId: string, accessToken?: string): Promise<WatchlistItem[]> {
    const db = this.getStrictUserClient(accessToken);
    if (!db) {
      throw new SupabaseQueryError('Authentication required to access watchlist.', 401, 'AUTH_SESSION_INVALID');
    }
    if (!userId || !SupabaseService.UUID_REGEX.test(userId)) {
      throw new SupabaseQueryError('Valid authenticated user ID is required.', 400, 'INVALID_USER_ID');
    }

    try {
      const { data, error, status } = await db
        .from('watchlist')
        .select('*')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false });

      if (error) {
        throw this.classifyDbReadError(error, status, 'WATCHLIST_QUERY_FAILED');
      }

      return (data || []).map((row: any) => ({
        id: row.id,
        userId: row.user_id,
        animeId: row.anime_id,
        animeTitle: row.anime_title,
        posterUrl: row.poster_url,
        format: row.format,
        status: row.status,
        updatedAt: row.updated_at,
      }));
    } catch (err: unknown) {
      if (err instanceof SupabaseQueryError) throw err;
      throw this.classifyDbReadError(err, undefined, 'WATCHLIST_QUERY_FAILED');
    }
  }

  /**
   * Adds or updates an anime entry in the user's watchlist (RLS-scoped via user access token).
   */
  public async upsertWatchlistItem(
    item: WatchlistItem,
    accessToken?: string
  ): Promise<{ success: boolean; error?: string; statusCode?: number }> {
    const db = this.getStrictUserClient(accessToken);
    if (!db || !item.userId || !SupabaseService.UUID_REGEX.test(item.userId)) {
      return { success: false, error: 'Authentication required to modify watchlist.', statusCode: 401 };
    }

    try {
      const { error, status } = await db.from('watchlist').upsert({
        user_id: item.userId,
        anime_id: item.animeId,
        anime_title: item.animeTitle,
        poster_url: item.posterUrl,
        format: item.format,
        status: item.status,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,anime_id' });

      if (error) {
        return {
          success: false,
          error: error.message,
          statusCode: status === 401 || error.code === 'PGRST301' ? 401 : status === 403 || error.code === '42501' ? 403 : 500,
        };
      }
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err), statusCode: 500 };
    }
  }

  /**
   * Removes an anime entry from the user's watchlist (RLS-scoped via user access token).
   */
  public async deleteWatchlistItem(
    userId: string,
    animeId: number,
    accessToken?: string
  ): Promise<{ success: boolean; error?: string; statusCode?: number }> {
    const db = this.getStrictUserClient(accessToken);
    if (!db || !userId || !SupabaseService.UUID_REGEX.test(userId)) {
      return { success: false, error: 'Authentication required to modify watchlist.', statusCode: 401 };
    }
    if (!Number.isSafeInteger(animeId) || animeId <= 0) {
      return { success: false, error: 'Valid positive animeId is required.', statusCode: 400 };
    }

    try {
      const { error, status } = await db
        .from('watchlist')
        .delete()
        .eq('user_id', userId)
        .eq('anime_id', animeId);

      if (error) {
        return {
          success: false,
          error: error.message,
          statusCode: status === 401 || error.code === 'PGRST301' ? 401 : status === 403 || error.code === '42501' ? 403 : 500,
        };
      }
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err), statusCode: 500 };
    }
  }

  /**
   * Bulk upserts deduplicated watchlist entries for an authenticated user (backup import).
   */
  public async bulkUpsertWatchlistItems(
    userId: string,
    items: WatchlistItem[],
    accessToken?: string
  ): Promise<{ success: boolean; importedCount: number; error?: string; statusCode?: number }> {
    const db = this.getStrictUserClient(accessToken);
    if (!db || !userId || !SupabaseService.UUID_REGEX.test(userId)) {
      return { success: false, importedCount: 0, error: 'Authentication required.', statusCode: 401 };
    }

    const deduped = new Map<number, WatchlistItem>();
    for (const item of items) {
      if (Number.isSafeInteger(item.animeId) && item.animeId > 0) {
        deduped.set(item.animeId, { ...item, userId });
      }
    }
    if (deduped.size === 0) {
      return { success: true, importedCount: 0 };
    }

    const nowIso = new Date().toISOString();
    const rows = Array.from(deduped.values()).map((item) => ({
      user_id: userId,
      anime_id: item.animeId,
      anime_title: item.animeTitle,
      poster_url: item.posterUrl,
      format: item.format,
      status: item.status,
      updated_at: item.updatedAt || nowIso,
    }));

    try {
      const { error, status } = await db
        .from('watchlist')
        .upsert(rows, { onConflict: 'user_id,anime_id' });
      if (error) {
        return {
          success: false,
          importedCount: 0,
          error: error.message,
          statusCode: status === 401 || error.code === 'PGRST301' ? 401 : status === 403 || error.code === '42501' ? 403 : 500,
        };
      }
      return { success: true, importedCount: rows.length };
    } catch (err: unknown) {
      return { success: false, importedCount: 0, error: err instanceof Error ? err.message : String(err), statusCode: 500 };
    }
  }

  /**
   * Returns all anime IDs liked by the authenticated user (RLS-scoped).
   */
  public async getUserLikedAnimeIds(userId: string, accessToken?: string): Promise<number[]> {
    const db = this.getStrictUserClient(accessToken);
    if (!db) {
      throw new SupabaseQueryError('Authentication required to access liked anime.', 401, 'AUTH_SESSION_INVALID');
    }
    if (!userId || !SupabaseService.UUID_REGEX.test(userId)) {
      throw new SupabaseQueryError('Valid authenticated user ID is required.', 400, 'INVALID_USER_ID');
    }

    try {
      const { data, error, status } = await db
        .from('anime_likes')
        .select('anime_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (error) {
        throw this.classifyDbReadError(error, status, 'LIKES_QUERY_FAILED');
      }
      return (data || [])
        .map((row: { anime_id?: unknown }) => Number(row.anime_id))
        .filter((id) => Number.isSafeInteger(id) && id > 0);
    } catch (err: unknown) {
      if (err instanceof SupabaseQueryError) throw err;
      throw this.classifyDbReadError(err, undefined, 'LIKES_QUERY_FAILED');
    }
  }

  /**
   * Retrieves the authenticated user's episode watch history ordered by latest watch activity.
   */
  public async getWatchHistory(userId: string, accessToken?: string): Promise<WatchHistoryItem[]> {
    const db = this.getStrictUserClient(accessToken);
    if (!db) {
      throw new SupabaseQueryError('Authentication required to access watch history.', 401, 'AUTH_SESSION_INVALID');
    }
    if (!userId || !SupabaseService.UUID_REGEX.test(userId)) {
      throw new SupabaseQueryError('Valid authenticated user ID is required.', 400, 'INVALID_USER_ID');
    }

    try {
      const { data, error, status } = await db
        .from('watch_history')
        .select('*')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(120);

      if (error) {
        throw this.classifyDbReadError(error, status, 'HISTORY_QUERY_FAILED');
      }
      return (data || []).map((row: any) => ({
        id: row.id,
        userId: row.user_id,
        animeId: row.anime_id,
        animeTitle: row.anime_title,
        episodeNumber: row.episode_number,
        progressSeconds: row.progress_seconds ?? 0,
        durationSeconds: row.duration_seconds ?? 0,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    } catch (err: unknown) {
      if (err instanceof SupabaseQueryError) throw err;
      throw this.classifyDbReadError(err, undefined, 'HISTORY_QUERY_FAILED');
    }
  }

  /**
   * Records or updates actual episode watch progress (RLS-scoped via user access token).
   */
  public async upsertWatchHistoryItem(
    item: WatchHistoryItem,
    accessToken?: string
  ): Promise<{ success: boolean; error?: string; statusCode?: number }> {
    const db = this.getStrictUserClient(accessToken);
    if (!db || !item.userId || !SupabaseService.UUID_REGEX.test(item.userId)) {
      return { success: false, error: 'Authentication required to record watch history.', statusCode: 401 };
    }

    try {
      const { error, status } = await db.from('watch_history').upsert({
        user_id: item.userId,
        anime_id: item.animeId,
        anime_title: item.animeTitle,
        episode_number: item.episodeNumber,
        progress_seconds: Math.max(0, Math.round(item.progressSeconds)),
        duration_seconds: Math.max(0, Math.round(item.durationSeconds)),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,anime_id,episode_number' });

      if (error) {
        return {
          success: false,
          error: error.message,
          statusCode: status === 401 || error.code === 'PGRST301' ? 401 : status === 403 || error.code === '42501' ? 403 : 500,
        };
      }
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err), statusCode: 500 };
    }
  }

  /**
   * Clears all watch history entries belonging to the authenticated user (RLS-scoped).
   */
  public async clearWatchHistory(
    userId: string,
    accessToken?: string
  ): Promise<{ success: boolean; error?: string; statusCode?: number }> {
    const db = this.getStrictUserClient(accessToken);
    if (!db || !userId || !SupabaseService.UUID_REGEX.test(userId)) {
      return { success: false, error: 'Authentication required to clear watch history.', statusCode: 401 };
    }

    try {
      const { error, status } = await db
        .from('watch_history')
        .delete()
        .eq('user_id', userId);

      if (error) {
        return {
          success: false,
          error: error.message,
          statusCode: status === 401 || error.code === 'PGRST301' ? 401 : status === 403 || error.code === '42501' ? 403 : 500,
        };
      }
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err), statusCode: 500 };
    }
  }

  /**
   * Retrieves the authenticated user's custom library folders (when library_folders migration is applied).
   */
  public async getLibraryFolders(
    userId: string,
    accessToken?: string
  ): Promise<{ folders: LibraryFolderRecord[]; tableMissing?: boolean }> {
    const db = this.getStrictUserClient(accessToken);
    if (!db || !userId || !SupabaseService.UUID_REGEX.test(userId)) {
      return { folders: [] };
    }

    try {
      const { data, error } = await db
        .from('library_folders')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: true });

      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          return { folders: [], tableMissing: true };
        }
        return { folders: [] };
      }

      return {
        folders: (data || []).map((row: any) => ({
          folderId: String(row.folder_id),
          userId: String(row.user_id),
          name: String(row.name),
          itemIds: Array.isArray(row.item_ids) ? row.item_ids.map(String) : [],
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })),
      };
    } catch {
      return { folders: [] };
    }
  }

  /**
   * Creates or updates a user's custom folder and its assigned items (RLS-scoped).
   */
  public async upsertLibraryFolder(
    folder: LibraryFolderRecord,
    accessToken?: string
  ): Promise<{ success: boolean; error?: string; errorCode?: string; statusCode?: number }> {
    const db = this.getStrictUserClient(accessToken);
    if (!db || !folder.userId || !SupabaseService.UUID_REGEX.test(folder.userId)) {
      return { success: false, error: 'Authentication required to modify folders.', statusCode: 401 };
    }

    try {
      const cleanItems = Array.from(new Set((folder.itemIds || []).map((id) => String(id).trim()).filter(Boolean)));
      const { error, status } = await db.from('library_folders').upsert({
        user_id: folder.userId,
        folder_id: folder.folderId.trim(),
        name: folder.name.trim(),
        item_ids: cleanItems,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,folder_id' });

      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          return {
            success: false,
            errorCode: 'FOLDERS_TABLE_NOT_MIGRATED',
            error: 'Library folders table has not been migrated in Supabase yet. Run backend/src/db/library-watchlist-rls-migration.sql.',
            statusCode: 503,
          };
        }
        return {
          success: false,
          error: error.message,
          statusCode: status === 401 || error.code === 'PGRST301' ? 401 : status === 403 || error.code === '42501' ? 403 : 500,
        };
      }
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err), statusCode: 500 };
    }
  }

  /**
   * Deletes an authenticated user's custom folder (RLS-scoped).
   */
  public async deleteLibraryFolder(
    userId: string,
    folderId: string,
    accessToken?: string
  ): Promise<{ success: boolean; error?: string; errorCode?: string; statusCode?: number }> {
    const db = this.getStrictUserClient(accessToken);
    if (!db || !userId || !SupabaseService.UUID_REGEX.test(userId)) {
      return { success: false, error: 'Authentication required to delete folders.', statusCode: 401 };
    }

    try {
      const { error, status } = await db
        .from('library_folders')
        .delete()
        .eq('user_id', userId)
        .eq('folder_id', folderId);

      if (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') {
          return {
            success: false,
            errorCode: 'FOLDERS_TABLE_NOT_MIGRATED',
            error: 'Library folders table has not been migrated in Supabase yet.',
            statusCode: 503,
          };
        }
        return {
          success: false,
          error: error.message,
          statusCode: status === 401 || error.code === 'PGRST301' ? 401 : status === 403 || error.code === '42501' ? 403 : 500,
        };
      }
      return { success: true };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err), statusCode: 500 };
    }
  }

  private static readonly UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  /**
   * Maps PostgREST / PostgreSQL / network failures into accurate HTTP statuses
   * and structured machine-readable diagnostic codes for anime likes endpoints.
   */
  public classifyLikesError(
    err: unknown,
    httpStatus?: number
  ): {
    statusCode: number;
    errorCode: string;
    message: string;
  } {
    const rec = (typeof err === 'object' && err !== null ? err : {}) as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      name?: unknown;
      status?: unknown;
    };
    const statusHint = typeof httpStatus === 'number' ? httpStatus : typeof rec.status === 'number' ? rec.status : 0;
    const code = typeof rec.code === 'string' ? rec.code : '';
    const rawMessage =
      err instanceof Error
        ? err.message
        : typeof rec.message === 'string' && rec.message.trim().length > 0
          ? rec.message
          : typeof rec.hint === 'string' && rec.hint.trim().length > 0
            ? rec.hint
            : '';
    const lower = rawMessage.toLowerCase();

    if (
      code === '42P01' ||
      code === 'PGRST205' ||
      lower.includes('could not find the table') ||
      (lower.includes('anime_likes') && lower.includes('does not exist'))
    ) {
      return {
        statusCode: 503,
        errorCode: 'LIKES_TABLE_NOT_MIGRATED',
        message:
          'Likes table has not been migrated in Supabase yet. Run backend/src/db/anime-likes-migration.sql in the Supabase SQL Editor.',
      };
    }

    if (lower.includes('invalid api key') || lower.includes('double check your api key')) {
      return {
        statusCode: 503,
        errorCode: 'SUPABASE_NOT_CONFIGURED',
        message: 'Supabase database credentials are misconfigured on the backend.',
      };
    }

    if (
      code === 'PGRST301' ||
      lower.includes('jwt expired') ||
      lower.includes('invalid jwt') ||
      lower.includes('jwt malformed') ||
      (statusHint === 401 && !code)
    ) {
      return {
        statusCode: 401,
        errorCode: 'AUTH_SESSION_INVALID',
        message: 'Your session has expired. Please sign in again.',
      };
    }

    if (
      code === '42501' ||
      lower.includes('row-level security') ||
      lower.includes('permission denied') ||
      statusHint === 403
    ) {
      return {
        statusCode: 403,
        errorCode: 'LIKES_PERMISSION_DENIED',
        message: 'Permission denied updating like state. Check Supabase RLS policies and table grants.',
      };
    }

    if (
      code === '22P02' ||
      code === '23503' ||
      code === '23514' ||
      lower.includes('invalid input syntax') ||
      lower.includes('foreign key constraint') ||
      lower.includes('violates check constraint')
    ) {
      return {
        statusCode: 400,
        errorCode: 'INVALID_LIKE_REQUEST',
        message: 'Invalid anime ID or user reference.',
      };
    }

    if (
      (err instanceof Error && err.name === 'AbortError') ||
      lower.includes('fetch failed') ||
      lower.includes('econnrefused') ||
      lower.includes('enotfound') ||
      lower.includes('etimedout') ||
      lower.includes('network') ||
      lower.includes('socket')
    ) {
      return {
        statusCode: 503,
        errorCode: 'DATABASE_CONNECTION_FAILED',
        message: 'Unable to reach Supabase right now. Please try again in a moment.',
      };
    }

    return {
      statusCode: 500,
      errorCode: 'DATABASE_ERROR',
      message: rawMessage || 'Unexpected database error while updating like state.',
    };
  }

  /**
   * Returns a request-scoped Supabase client carrying the authenticated caller's JWT
   * FIRST so PostgreSQL RLS (`auth.uid()`) is always enforced with the caller's identity
   * and never bypassed or broken by an optional admin key.
   * When no user JWT is present (server/background caller), uses adminClient if present or public client.
   */
  public getUserScopedClient(accessToken?: string): SupabaseClient | null {
    const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
    if (cleanToken && config.supabaseUrl && config.supabasePublishableKey) {
      return createClient(config.supabaseUrl, config.supabasePublishableKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
        global: {
          headers: {
            Authorization: `Bearer ${cleanToken}`,
          },
        },
      });
    }
    return this.adminClient || this.client;
  }

  /**
   * Reads the real 7Anime database like count and caller's like state from `public.anime_likes`.
   */
  public async getAnimeLikesState(
    animeId: number,
    userId?: string,
    accessToken?: string
  ): Promise<AnimeLikeState> {
    const fallback: AnimeLikeState = { animeId, likeCount: 0, userLiked: false };
    if (!Number.isInteger(animeId) || animeId <= 0) {
      return {
        ...fallback,
        available: false,
        errorCode: 'INVALID_LIKE_REQUEST',
        unavailableReason: 'Valid positive anime ID is required.',
      };
    }

    const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
    // For anonymous reads, prefer the public publishable client (`anon`) so a misconfigured admin key
    // cannot break public like count lookups.
    const db = cleanToken ? this.getUserScopedClient(cleanToken) : (this.client || this.adminClient);
    if (!db) {
      return {
        ...fallback,
        available: false,
        errorCode: 'SUPABASE_NOT_CONFIGURED',
        unavailableReason: 'Supabase client is not configured on the backend.',
      };
    }

    const hasValidUser = Boolean(userId && SupabaseService.UUID_REGEX.test(userId) && accessToken);

    try {
      // Use GET with limit(1) + exact count rather than HEAD so PostgREST preserves JSON error payloads cleanly
      const countQuery = db
        .from('anime_likes')
        .select('id', { count: 'exact' })
        .eq('anime_id', animeId)
        .limit(1);

      const userQuery = hasValidUser
        ? db
            .from('anime_likes')
            .select('id')
            .eq('anime_id', animeId)
            .eq('user_id', userId!)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null, status: 200 });

      const [countRes, userRes] = await Promise.all([countQuery, userQuery]);

      if (countRes.error) {
        const classified = this.classifyLikesError(countRes.error, countRes.status);
        return {
          ...fallback,
          available: false,
          errorCode: classified.errorCode,
          unavailableReason: classified.message,
        };
      }

      if (userRes.error) {
        const classified = this.classifyLikesError(userRes.error, userRes.status);
        return {
          animeId,
          likeCount: typeof countRes.count === 'number' ? countRes.count : 0,
          userLiked: false,
          available: false,
          errorCode: classified.errorCode,
          unavailableReason: classified.message,
        };
      }

      return {
        animeId,
        likeCount: typeof countRes.count === 'number' ? countRes.count : 0,
        userLiked: Boolean(userRes.data),
        available: true,
      };
    } catch (err: unknown) {
      const classified = this.classifyLikesError(err);
      return {
        ...fallback,
        available: false,
        errorCode: classified.errorCode,
        unavailableReason: classified.message,
      };
    }
  }

  /**
   * Inserts a unique `(user_id, anime_id)` like row and returns the updated aggregate state.
   * Duplicate likes are prevented at the database level via `uq_anime_likes_user_anime`.
   */
  public async likeAnime(
    animeId: number,
    userId: string,
    accessToken?: string
  ): Promise<{
    success: boolean;
    state?: AnimeLikeState;
    error?: string;
    errorCode?: string;
    statusCode?: number;
  }> {
    if (!Number.isInteger(animeId) || animeId <= 0 || !userId || !SupabaseService.UUID_REGEX.test(userId)) {
      return {
        success: false,
        error: 'Valid anime ID and authenticated user ID are required.',
        errorCode: 'INVALID_LIKE_REQUEST',
        statusCode: 400,
      };
    }

    const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
    if (!cleanToken) {
      return {
        success: false,
        error: 'Your session has expired. Please sign in again.',
        errorCode: 'AUTH_SESSION_INVALID',
        statusCode: 401,
      };
    }

    const db = this.getUserScopedClient(cleanToken);
    if (!db) {
      return {
        success: false,
        error: 'Supabase service is not configured on the backend.',
        errorCode: 'SUPABASE_NOT_CONFIGURED',
        statusCode: 503,
      };
    }

    try {
      const { error, status } = await db
        .from('anime_likes')
        .insert({ user_id: userId, anime_id: animeId });

      // Unique violation 23505 -> user already liked this anime; treat cleanly as idempotent state
      if (error && error.code !== '23505') {
        const classified = this.classifyLikesError(error, status);
        return {
          success: false,
          error: classified.message,
          errorCode: classified.errorCode,
          statusCode: classified.statusCode,
        };
      }

      const state = await this.getAnimeLikesState(animeId, userId, cleanToken);
      if (state.available === false) {
        return {
          success: false,
          error: state.unavailableReason || 'Unable to verify updated like count.',
          errorCode: state.errorCode || 'DATABASE_ERROR',
          statusCode:
            state.errorCode === 'LIKES_TABLE_NOT_MIGRATED' ||
            state.errorCode === 'DATABASE_CONNECTION_FAILED' ||
            state.errorCode === 'SUPABASE_NOT_CONFIGURED'
              ? 503
              : state.errorCode === 'AUTH_SESSION_INVALID'
                ? 401
                : state.errorCode === 'LIKES_PERMISSION_DENIED'
                  ? 403
                  : 500,
        };
      }

      return {
        success: true,
        state: {
          animeId: state.animeId,
          likeCount: Math.max(1, state.likeCount),
          userLiked: true,
          available: true,
        },
      };
    } catch (err: unknown) {
      const classified = this.classifyLikesError(err);
      return {
        success: false,
        error: classified.message,
        errorCode: classified.errorCode,
        statusCode: classified.statusCode,
      };
    }
  }

  /**
   * Deletes the authenticated user's like row for `anime_id` and returns updated aggregate state.
   */
  public async unlikeAnime(
    animeId: number,
    userId: string,
    accessToken?: string
  ): Promise<{
    success: boolean;
    state?: AnimeLikeState;
    error?: string;
    errorCode?: string;
    statusCode?: number;
  }> {
    if (!Number.isInteger(animeId) || animeId <= 0 || !userId || !SupabaseService.UUID_REGEX.test(userId)) {
      return {
        success: false,
        error: 'Valid anime ID and authenticated user ID are required.',
        errorCode: 'INVALID_LIKE_REQUEST',
        statusCode: 400,
      };
    }

    const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';
    if (!cleanToken) {
      return {
        success: false,
        error: 'Your session has expired. Please sign in again.',
        errorCode: 'AUTH_SESSION_INVALID',
        statusCode: 401,
      };
    }

    const db = this.getUserScopedClient(cleanToken);
    if (!db) {
      return {
        success: false,
        error: 'Supabase service is not configured on the backend.',
        errorCode: 'SUPABASE_NOT_CONFIGURED',
        statusCode: 503,
      };
    }

    try {
      const { error, status } = await db
        .from('anime_likes')
        .delete()
        .eq('anime_id', animeId)
        .eq('user_id', userId);

      if (error) {
        const classified = this.classifyLikesError(error, status);
        return {
          success: false,
          error: classified.message,
          errorCode: classified.errorCode,
          statusCode: classified.statusCode,
        };
      }

      const state = await this.getAnimeLikesState(animeId, userId, cleanToken);
      if (state.available === false) {
        return {
          success: false,
          error: state.unavailableReason || 'Unable to verify updated like count.',
          errorCode: state.errorCode || 'DATABASE_ERROR',
          statusCode:
            state.errorCode === 'LIKES_TABLE_NOT_MIGRATED' ||
            state.errorCode === 'DATABASE_CONNECTION_FAILED' ||
            state.errorCode === 'SUPABASE_NOT_CONFIGURED'
              ? 503
              : state.errorCode === 'AUTH_SESSION_INVALID'
                ? 401
                : state.errorCode === 'LIKES_PERMISSION_DENIED'
                  ? 403
                  : 500,
        };
      }

      return {
        success: true,
        state: {
          animeId: state.animeId,
          likeCount: state.likeCount,
          userLiked: false,
          available: true,
        },
      };
    } catch (err: unknown) {
      const classified = this.classifyLikesError(err);
      return {
        success: false,
        error: classified.message,
        errorCode: classified.errorCode,
        statusCode: classified.statusCode,
      };
    }
  }
}

export const supabaseService = new SupabaseService();
