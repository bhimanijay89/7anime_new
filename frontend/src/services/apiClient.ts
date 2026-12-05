import type {
  ResolvedAnime,
  ArtworkResolution,
  AnimeSearchResult,
  AnimeLogoResult,
  AnimeExternalIds,
  AnimeEpisodeCatalogue,
  RecentAiredEpisodeItem,
  WeeklyScheduleResponse,
  EpisodeNotificationItem,
  AnimeCommunityResponse,
  AnimeReviewsResponse,
  AnimeLikeState,
  PushSubscriptionSummary,
  RegisterPushSubscriptionInput,
  VapidPublicKeyStatus,
} from '@7anime/shared';
import { cacheManager } from './cache';

export interface BackendHealthResponse {
  status: string;
  service: string;
  version: string;
  timestamp: string;
  uptimeSeconds: number;
  memoryUsageMb: number;
  environment: {
    port: number;
    nodeEnv: string;
    corsOrigins: string[];
    providersConfigured: {
      tmdbApiKey: boolean;
      tmdbReadAccessToken: boolean;
      upstashRedis: boolean;
      anilist: boolean;
      mal?: boolean;
    };
  };
}

export interface ClientAuthConfig {
  googleOAuthEnabled: boolean;
  supabaseUrl: string | null;
  supabasePublishableKey: string | null;
  publicLogoUrl?: string;
}

export interface UserProfileResponse {
  user: {
    id: string;
    email: string;
    createdAt?: string;
    email_confirmed_at?: string | null;
    app_metadata?: {
      provider?: string;
      providers?: string[];
      [key: string]: any;
    };
    user_metadata?: Record<string, any>;
  };
  profile: {
    id: string;
    email: string;
    username?: string;
    displayName?: string;
    avatarUrl?: string;
    bannerUrl?: string;
    banner?: string;
    avatarDecoration?: string;
    bannerEffect?: string;
    frameStyle?: string;
    usernameGlow?: string | null;
    visibility?: any;
    bio?: string;
  };
}

function isJwtExpiredOrExpiring(token: string | null | undefined, skewMs = 30_000): boolean {
  if (!token || typeof token !== 'string') return true;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return false;
    return payload.exp * 1000 <= Date.now() + skewMs;
  } catch {
    return false;
  }
}

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;

  constructor(message: string, status: number, errorCode?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.errorCode = errorCode;
  }
}

class ApiClient {
  private baseUrl: string;
  private authToken: string | null = null;
  private refreshPromise: Promise<boolean> | null = null;

  private readonly SESSION_STORAGE_KEY = '7anime_auth_session';

  constructor() {
    const env = (typeof import.meta !== 'undefined' && (import.meta as any).env) || {};
    const isDev = Boolean(env.DEV);

    if (isDev) {
      // Local development MUST communicate ONLY with the local backend by default.
      // An explicit development override can be provided via VITE_DEV_API_BASE_URL.
      // Standard production environment variables (VITE_API_BASE_URL / VITE_API_URL) NEVER route dev traffic to Render.
      const devOverride = (env.VITE_DEV_API_BASE_URL as string | undefined)?.trim();
      const raw = devOverride || 'http://localhost:3001/api';
      const clean = raw.replace(/\/+$/, '');
      this.baseUrl = clean.endsWith('/api') ? clean : `${clean}/api`;
    } else {
      // Production mode: communicate with Render backend via Vercel env variable, or fallback to /api
      const prodUrl = String(env.VITE_API_BASE_URL || env.VITE_API_URL || '').trim();
      if (!prodUrl) {
        this.baseUrl = '/api';
      } else {
        const clean = prodUrl.replace(/\/+$/, '');
        this.baseUrl = clean.endsWith('/api') ? clean : `${clean}/api`;
      }
    }

    // Restore active session token from tab-scoped sessionStorage if present
    const stored = this.getStoredSession();
    if (stored?.access_token) {
      this.authToken = stored.access_token;
    }
  }

  /**
   * Returns normalized API base URL (guaranteed to end in /api).
   */
  public getBaseUrl(): string {
    return this.baseUrl;
  }

  /**
   * Persists active session into tab-scoped sessionStorage and memory.
   */
  public saveSession(session: any) {
    if (session?.access_token) {
      this.authToken = session.access_token;
      try {
        sessionStorage.setItem(this.SESSION_STORAGE_KEY, JSON.stringify(session));
      } catch { }
    }
  }

  /**
   * Retrieves tab-scoped session from sessionStorage.
   */
  public getStoredSession(): any | null {
    try {
      const raw = sessionStorage.getItem(this.SESSION_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  /**
   * Purges active session from memory and sessionStorage.
   */
  public clearSession() {
    this.authToken = null;
    try {
      sessionStorage.removeItem(this.SESSION_STORAGE_KEY);
    } catch { }
  }

  /**
   * Sets or clears the active Supabase JWT session token.
   */
  public setAuthToken(token: string | null) {
    this.authToken = token;
    if (!token) {
      this.clearSession();
    }
  }

  /**
   * Returns current auth token.
   */
  public getAuthToken(): string | null {
    return this.authToken;
  }

  /**
   * Returns true if client has an active authenticated session token.
   */
  public isAuthenticated(): boolean {
    return Boolean(this.authToken);
  }

  /**
   * Merges default headers with Authorization Bearer if available.
   */
  private getHeaders(custom: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...custom,
    };
    if (this.authToken) {
      headers['Authorization'] = `Bearer ${this.authToken}`;
    }
    return headers;
  }

  /**
   * Resilient fetch with timeout protection and automatic fallback between configured baseUrl and relative /api Vite proxy.
   */
  public async safeFetch(
    urlPath: string,
    options: RequestInit & { timeoutMs?: number } = {}
  ): Promise<Response> {
    const { timeoutMs = 10000, signal: callerSignal, ...fetchOptions } = options;
    const customHeaders = (fetchOptions.headers as Record<string, string>) || {};
    const headers = this.getHeaders(customHeaders);
    const cleanPath = urlPath.startsWith('/') ? urlPath : `/${urlPath}`;
    const primaryUrl = `${this.baseUrl}${cleanPath}`;

    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const onCallerAbort = () => controller.abort();
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }

    try {
      const res = await fetch(primaryUrl, {
        ...fetchOptions,
        headers,
        signal: controller.signal,
      });
      return res;
    } catch (primaryErr) {
      // If direct backend request fails (e.g. port/origin network block during local development),
      // seamlessly fallback to the relative /api dev proxy on the same origin.
      if (
        !callerSignal?.aborted &&
        typeof window !== 'undefined' &&
        (primaryUrl.startsWith('http://localhost:') || primaryUrl.startsWith('http://127.0.0.1:'))
      ) {
        const proxyUrl = `/api${cleanPath}`;
        try {
          return await fetch(proxyUrl, {
            ...fetchOptions,
            headers,
            signal: controller.signal,
          });
        } catch {
          throw primaryErr;
        }
      }
      throw primaryErr;
    } finally {
      if (timer) clearTimeout(timer);
      if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }

  /**
   * Fetches the backend health diagnostics.
   * Checks /api/health with automatic root /health fallback.
   */
  async getHealth(): Promise<BackendHealthResponse> {
    const res = await fetch(`${this.baseUrl}/health`, {
      headers: this.getHeaders(),
      credentials: 'include',
    });

    if (!res.ok) {
      // Fallback: If /api/health returned non-200, attempt bare /health root endpoint
      const rootUrl = this.baseUrl.replace(/\/api\/?$/, '');
      if (rootUrl && rootUrl !== this.baseUrl) {
        try {
          const fallbackRes = await fetch(`${rootUrl}/health`, {
            headers: this.getHeaders(),
            credentials: 'include',
          });
          if (fallbackRes.ok) {
            return fallbackRes.json();
          }
        } catch { }
      }
      throw new Error(`API health check failed with status: ${res.status}`);
    }

    return res.json();
  }

  /**
   * Returns the direct backend entrypoint for Google OAuth initiation.
   * Direct top-level navigation allows the backend to set the oauth_state cookie
   * in a first-party context, preventing third-party cookie blocks across all browsers.
   */
  getGoogleLoginUrl(): string {
    return `${this.baseUrl}/auth/google`;
  }

  /**
   * Fetches the Google OAuth authorization redirect URL from backend.
   */
  async getGoogleOAuthUrl(): Promise<{ success: boolean; url?: string; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/auth/google/url`, {
        headers: this.getHeaders(),
        credentials: 'include',
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        return {
          success: false,
          error: `Authentication server returned non-JSON response (HTTP ${res.status}).`,
        };
      }

      const json = await res.json();
      if (!res.ok || !json.success) {
        return {
          success: false,
          error: json.error || `Failed to retrieve Google OAuth URL (HTTP ${res.status}).`,
        };
      }

      return {
        success: true,
        url: json.url,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        error: `Network failure connecting to authentication server: ${message}`,
      };
    }
  }

  /**
   * Exchanges a single-use authorization ticket with backend for an active Supabase session.
   * Eliminates long-lived token exposure in browser URL history.
   */
  async exchangeAuthTicket(ticket: string): Promise<{ success: boolean; session?: any; error?: string }> {
    try {
      const res = await fetch(`${this.baseUrl}/auth/session/exchange`, {
        method: 'POST',
        headers: this.getHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({ ticket }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        return { success: false, error: `Auth exchange returned non-JSON response (HTTP ${res.status})` };
      }

      const json = await res.json();
      if (!res.ok || !json.success || !json.session) {
        return { success: false, error: json.error || 'Failed to exchange authorization ticket.' };
      }

      this.saveSession(json.session);
      return { success: true, session: json.session };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Executes an authenticated fetch and transparently retries once if an expired 1-hour JWT returns 401.
   */
  public async safeAuthenticatedFetch(
    urlPath: string,
    options: RequestInit & { timeoutMs?: number } = {}
  ): Promise<Response> {
    if (this.authToken && isJwtExpiredOrExpiring(this.authToken)) {
      await this.refreshSession().catch(() => false);
    }

    let res = await this.safeFetch(urlPath, options);
    if (res.status === 401) {
      const refreshed = await this.refreshSession().catch(() => false);
      if (refreshed) {
        res = await this.safeFetch(urlPath, options);
      }
    }
    return res;
  }

  /**
   * Refreshes an expired Supabase session.
   * Coordinates with browser Supabase SDK storage first (avoiding Refresh Token Rotation double-spend races)
   * and falls back to `/api/auth/session/refresh` for Google OAuth backend-issued sessions.
   */
  async refreshSession(): Promise<boolean> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async (): Promise<boolean> => {
      try {
        // 1. If browser Supabase client owns the active session (Email / Discord PKCE), let it rotate cleanly
        try {
          const { getSupabaseClient } = await import('./supabase');
          const sb = await getSupabaseClient();
          const { data: currentData } = await sb.auth.getSession();
          if (currentData?.session?.refresh_token) {
            if (currentData.session.access_token && !isJwtExpiredOrExpiring(currentData.session.access_token)) {
              this.saveSession(currentData.session);
              return true;
            }
            const { data: refreshedData, error: refreshErr } = await sb.auth.refreshSession();
            if (!refreshErr && refreshedData?.session?.access_token) {
              this.saveSession(refreshedData.session);
              return true;
            }
          }
        } catch {
          // Fall through to backend refresh path
        }

        // 2. Fallback for Google OAuth sessions stored via exchangeAuthTicket / HttpOnly cookies
        const stored = this.getStoredSession();
        if (!stored?.refresh_token) {
          return false;
        }

        const res = await fetch(`${this.baseUrl}/auth/session/refresh`, {
          method: 'POST',
          headers: this.getHeaders({ 'Content-Type': 'application/json' }),
          credentials: 'include',
          body: JSON.stringify({ refresh_token: stored.refresh_token }),
        });

        if (!res.ok) {
          this.clearSession();
          return false;
        }

        const json = await res.json();
        if (json.success && json.session) {
          this.saveSession(json.session);
          return true;
        }

        this.clearSession();
        return false;
      } catch {
        this.clearSession();
        return false;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  /**
   * Server-side logout: calls backend logout endpoint and clears local session.
   */
  async logout(tokenOverride?: string | null): Promise<{ success: boolean }> {
    try {
      const headers = this.getHeaders();
      if (tokenOverride) {
        headers['Authorization'] = `Bearer ${tokenOverride}`;
      }
      await fetch(`${this.baseUrl}/auth/logout`, {
        method: 'POST',
        headers,
        credentials: 'include',
      });
    } catch { } finally {
      this.clearSession();
    }
    return { success: true };
  }

  /**
   * Checks passive session status via /api/auth/session (returns HTTP 200 even when unauthenticated)
   * so guest page loads never emit spurious 401 network errors while still honoring HttpOnly cookies.
   */
  async getOptionalSession(): Promise<UserProfileResponse | null> {
    try {
      const res = await fetch(`${this.baseUrl}/auth/session`, {
        headers: this.getHeaders(),
        credentials: 'include',
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json?.success && json?.authenticated && json?.data
        ? (json.data as UserProfileResponse)
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Restores authenticated session on page load without producing spurious 401 errors for guests.
   */
  async restoreSession(): Promise<UserProfileResponse | null> {
    if (!this.authToken) {
      const stored = this.getStoredSession();
      if (stored?.access_token) {
        this.authToken = stored.access_token;
      }
    }

    if (!this.authToken) {
      const cookieSession = await this.getOptionalSession();
      if (cookieSession?.user) return cookieSession;
      return null;
    }

    if (isJwtExpiredOrExpiring(this.authToken)) {
      await this.refreshSession().catch(() => false);
    }

    let profile = this.authToken ? await this.getMe() : null;
    if (!profile) {
      const refreshed = await this.refreshSession();
      if (refreshed) {
        profile = await this.getMe();
      }
    }

    if (!profile) {
      this.clearSession();
    }

    return profile;
  }

  private async postEmailAuthGateway<T = Record<string, unknown>>(
    endpoint: string,
    payload: Record<string, unknown>
  ): Promise<{
    ok: boolean;
    status: number;
    data: T | null;
    error: { message: string; code?: string; status: number } | null;
  }> {
    try {
      const res = await fetch(`${this.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: this.getHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || json?.success === false) {
        return {
          ok: false,
          status: res.status,
          data: null,
          error: {
            message: String(
              json?.error ||
                json?.message ||
                (res.status === 429
                  ? 'Too many requests. Please wait a moment and try again.'
                  : res.status === 503
                    ? 'Authentication service is temporarily unavailable. Please try again shortly.'
                    : `Authentication request failed (HTTP ${res.status})`)
            ),
            code: typeof json?.errorCode === 'string' ? json.errorCode : undefined,
            status: res.status,
          },
        };
      }
      return {
        ok: true,
        status: res.status,
        data: (json as T) ?? null,
        error: null,
      };
    } catch {
      return {
        ok: false,
        status: 503,
        data: null,
        error: {
          message: 'Unable to reach authentication server. Please try again shortly.',
          code: 'auth_unavailable',
          status: 503,
        },
      };
    }
  }

  async emailGatewayLogin(input: {
    email: string;
    password: string;
    captchaToken?: string;
  }) {
    return this.postEmailAuthGateway<{ session?: Record<string, unknown> }>('/auth/email/login', {
      email: input.email,
      password: input.password,
      ...(input.captchaToken ? { captchaToken: input.captchaToken } : {}),
    });
  }

  async emailGatewaySignup(input: {
    email: string;
    password: string;
    username: string;
    captchaToken?: string;
  }) {
    return this.postEmailAuthGateway<{
      session?: Record<string, unknown> | null;
      user?: Record<string, unknown> | null;
    }>('/auth/email/signup', {
      email: input.email,
      password: input.password,
      username: input.username,
      ...(input.captchaToken ? { captchaToken: input.captchaToken } : {}),
    });
  }

  async emailGatewayVerifyOtp(input: { email: string; token: string }) {
    return this.postEmailAuthGateway<{ session?: Record<string, unknown> }>('/auth/email/verify-otp', {
      email: input.email,
      token: input.token,
    });
  }

  async emailGatewayResendOtp(input: { email: string; captchaToken?: string }) {
    return this.postEmailAuthGateway('/auth/email/resend', {
      email: input.email,
      ...(input.captchaToken ? { captchaToken: input.captchaToken } : {}),
    });
  }

  async emailGatewayRecovery(input: { email: string; captchaToken?: string }) {
    return this.postEmailAuthGateway('/auth/email/recovery', {
      email: input.email,
      ...(input.captchaToken ? { captchaToken: input.captchaToken } : {}),
    });
  }

  /**
   * Checks whether a username is available during signup without exposing user accounts.
   */
  async checkUsernameAvailability(username: string): Promise<{ available: boolean; checkSkipped?: boolean }> {
    try {
      const clean = encodeURIComponent(username.trim());
      const res = await this.safeFetch(`/auth/username-available?username=${clean}`);
      if (!res.ok) {
        return { available: true, checkSkipped: true };
      }
      const json = await res.json();
      return {
        available: typeof json?.available === 'boolean' ? json.available : true,
        checkSkipped: Boolean(json?.checkSkipped),
      };
    } catch {
      return { available: true, checkSkipped: true };
    }
  }

  /**
   * Fetches client auth config from backend.
   */
  async getClientAuthConfig(): Promise<ClientAuthConfig | null> {
    try {
      const res = await fetch(`${this.baseUrl}/auth/config`, {
        headers: this.getHeaders(),
        credentials: 'include',
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json.success ? (json.data as ClientAuthConfig) : null;
    } catch {
      return null;
    }
  }

  /**
   * Fetches current authenticated user profile.
   */
  async getMe(): Promise<UserProfileResponse | null> {
    try {
      const res = await fetch(`${this.baseUrl}/auth/me`, {
        headers: this.getHeaders(),
        credentials: 'include',
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json.success ? (json.data as UserProfileResponse) : null;
    } catch {
      return null;
    }
  }

  /**
   * Updates user profile in Supabase PostgreSQL via backend.
   */
  async updateProfile(profileData: {
    username?: string;
    displayName?: string;
    avatarUrl?: string;
    bannerUrl?: string;
    banner?: string;
    avatarDecoration?: string;
    bannerEffect?: string;
    frameStyle?: string;
    usernameGlow?: string | null;
    visibility?: any;
    bio?: string;
  }) {
    const res = await this.safeAuthenticatedFetch('/auth/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(profileData),
    });
    return res.json();
  }

  /**
   * Fetches user watchlist.
   */
  async getWatchlist() {
    const res = await this.safeAuthenticatedFetch('/auth/watchlist', {
      credentials: 'include',
    });
    return res.json();
  }

  /**
   * Adds or updates anime in watchlist.
   */
  async updateWatchlist(item: { animeId: number; animeTitle: string; posterUrl?: string; format?: string; status: string }) {
    const res = await this.safeAuthenticatedFetch('/auth/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(item),
    });
    return res.json();
  }

  /**
   * Requests a password reset email via verified backend SMTP.
   */
  async sendPasswordReset(email: string, resetCodeOrUrl?: string) {
    const res = await fetch(`${this.baseUrl}/auth/password-reset`, {
      method: 'POST',
      headers: this.getHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'include',
      body: JSON.stringify({ email, resetCodeOrUrl }),
    });
    return res.json();
  }

  /**
   * Fetches resolved anime details by AniList ID with multi-layer caching,
   * in-flight deduplication, and Stale-While-Revalidate (SWR).
   */
  async getAnimeById(anilistId: number | string, forceRefresh = false): Promise<ResolvedAnime | null> {
    const key = `anime:detail:v11:${anilistId}`;
    if (forceRefresh) {
      await cacheManager.delete(key);
    }
    return cacheManager.getOrFetch<ResolvedAnime | null>(
      key,
      async () => {
        const res = await this.safeFetch(`/anime/${anilistId}`);
        if (!res.ok) {
          if (res.status === 404) return null;
          throw new Error(`API error ${res.status}: ${res.statusText}`);
        }
        const json = await res.json();
        return json.success && json.data ? (json.data as ResolvedAnime) : null;
      },
      {
        ttlMs: 12 * 60 * 60 * 1000, // 12 hours
        staleTtlMs: 24 * 60 * 60 * 1000, // 24 hours SWR
        tags: [`anime:${anilistId}`],
        negativeTtlMs: 60 * 1000,
        forceRefresh,
      }
    );
  }

  /**
   * Fetches specific artwork breakdown for an anime with multi-layer caching.
   */
  async getAnimeArtwork(anilistId: number | string, forceRefresh = false): Promise<ArtworkResolution | null> {
    const key = `anime:artwork:v10:${anilistId}`;
    if (forceRefresh) {
      await cacheManager.delete(key);
    }
    return cacheManager.getOrFetch<ArtworkResolution | null>(
      key,
      async () => {
        const res = await this.safeFetch(`/anime/${anilistId}/artwork`);
        if (!res.ok) {
          if (res.status === 404) return null;
          throw new Error(`Artwork fetch error ${res.status}`);
        }
        const json = await res.json();
        return json.success && json.data ? (json.data as ArtworkResolution) : null;
      },
      {
        ttlMs: 7 * 24 * 60 * 60 * 1000, // 7 days
        staleTtlMs: 30 * 24 * 60 * 60 * 1000, // 30 days SWR
        tags: [`anime:${anilistId}`],
        negativeTtlMs: 60 * 1000,
        forceRefresh,
      }
    );
  }

  /**
   * Searches anime catalog with 5-minute search caching and in-flight deduplication.
   */
  async searchAnime(query: string, page = 1, limit = 20): Promise<AnimeSearchResult> {
    const normalized = query.trim().toLowerCase();
    const key = `anime:search:${normalized}:${page}:${limit}`;
    return cacheManager.getOrFetch<AnimeSearchResult>(
      key,
      async () => {
        const res = await this.safeFetch(
          `/anime/search?q=${encodeURIComponent(query)}&page=${page}&limit=${limit}`
        );
        if (!res.ok) {
          throw new Error(`Search error ${res.status}`);
        }
        const json = await res.json();
        return json.data;
      },
      {
        ttlMs: 5 * 60 * 1000, // 5 minutes
        tags: ['search'],
      }
    );
  }

  /**
   * Fetches genuine transparent TMDB title logo with multi-layer caching and negative caching.
   */
  async getLogo(anilistId: number | string, forceRefresh = false): Promise<AnimeLogoResult | null> {
    const key = `anime:logo:v10:${anilistId}`;
    if (forceRefresh) {
      await cacheManager.delete(key);
    }

    return cacheManager.getOrFetch<AnimeLogoResult | null>(
      key,
      async () => {
        const res = await this.safeFetch(`/anime/${anilistId}/logo`, { timeoutMs: 4500 });
        if (!res.ok) return null;
        const json = await res.json();
        return json.success && json.data ? (json.data as AnimeLogoResult) : null;
      },
      {
        ttlMs: 24 * 60 * 60 * 1000, // 24 hours
        staleTtlMs: 7 * 24 * 60 * 60 * 1000, // 7 days SWR
        tags: [`anime:${anilistId}`],
        negativeTtlMs: 60 * 1000, // 60s cooldown for missing logos
        forceRefresh,
      }
    );
  }

  /**
   * Fetches batch genuine transparent TMDB title logos for a list of AniList IDs,
   * reusing already-cached logos and requesting only missing items from the backend.
   */
  async getBatchLogos(anilistIds: (number | string)[]): Promise<Record<string, AnimeLogoResult | null>> {
    if (!anilistIds || anilistIds.length === 0) return {};

    const results: Record<string, AnimeLogoResult | null> = {};
    const missingIds: string[] = [];

    // 1. Check local multi-tier cache for each ID
    await Promise.all(
      anilistIds.map(async (id) => {
        const key = `anime:logo:v10:${id}`;
        const cached = await cacheManager.get<AnimeLogoResult | null>(key);
        if (cached !== null && cached !== undefined) {
          results[String(id)] = cached;
        } else {
          missingIds.push(String(id));
        }
      })
    );

    // If all requested logos were warm in cache, return immediately with zero network requests!
    if (missingIds.length === 0) {
      return results;
    }

    try {
      const idsParam = missingIds.join(',');
      const res = await this.safeFetch(`/anime/logos?ids=${encodeURIComponent(idsParam)}`, {
        timeoutMs: 4500,
      });
      if (!res.ok) return results;
      const json = await res.json();
      const fresh = json.success ? (json.data as Record<string, AnimeLogoResult | null>) : {};

      for (const [id, logo] of Object.entries(fresh)) {
        results[id] = logo;
        const ttl = logo ? 24 * 60 * 60 * 1000 : 60 * 1000;
        void cacheManager.set(`anime:logo:v10:${id}`, logo, {
          ttlMs: ttl,
          tags: [`anime:${id}`],
          negativeTtlMs: 60 * 1000,
        });
      }
      return results;
    } catch {
      return results;
    }
  }

  /**
   * Fetches verified external IDs (AniList, MAL, TMDB, IMDb, OMDb) with 24-hour caching.
   */
  async getExternalIds(anilistId: number | string): Promise<AnimeExternalIds | null> {
    const key = `anime:ext_ids:${anilistId}`;
    return cacheManager.getOrFetch<AnimeExternalIds | null>(
      key,
      async () => {
        const res = await fetch(`${this.baseUrl}/anime/${anilistId}/external-ids`, {
          headers: this.getHeaders(),
        });
        if (!res.ok) return null;
        const json = await res.json();
        return json.success ? (json.data as AnimeExternalIds) : null;
      },
      {
        ttlMs: 24 * 60 * 60 * 1000, // 24 hours
        staleTtlMs: 7 * 24 * 60 * 60 * 1000,
        tags: [`anime:${anilistId}`],
      }
    );
  }

  /**
   * Fetches trending anime with 30-minute caching and SWR background revalidation.
   */
  async getTrending(page = 1, limit = 10): Promise<ResolvedAnime[]> {
    const key = `anime:trending:${page}:${limit}`;
    return cacheManager.getOrFetch<ResolvedAnime[]>(
      key,
      async () => {
        const res = await fetch(`${this.baseUrl}/anime/trending?page=${page}&limit=${limit}`, {
          headers: this.getHeaders(),
        });
        if (!res.ok) throw new Error(`Trending error ${res.status}`);
        const json = await res.json();
        return json.data || [];
      },
      {
        ttlMs: 30 * 60 * 1000, // 30 minutes
        staleTtlMs: 60 * 60 * 1000, // 1 hour SWR
        tags: ['trending'],
      }
    );
  }

  /**
   * Fetches verified episode catalogue for an anime by AniList ID with versioned caching.
   */
  async getEpisodes(anilistId: number | string, forceRefresh = false): Promise<AnimeEpisodeCatalogue | null> {
    const key = `anime:episodes:v11:${anilistId}`;
    if (forceRefresh) {
      await cacheManager.delete(key);
    }

    return cacheManager.getOrFetch<AnimeEpisodeCatalogue | null>(
      key,
      async () => {
        const res = await this.safeFetch(`/anime/${anilistId}/episodes`);
        if (!res.ok) return null;
        const json = await res.json();
        return json.success && json.data ? (json.data as AnimeEpisodeCatalogue) : null;
      },
      {
        ttlMs: 5 * 60 * 1000, // 5 minutes fresh TTL
        staleTtlMs: 15 * 60 * 1000, // 15 minutes SWR
        tags: [`anime:${anilistId}`],
        negativeTtlMs: 30 * 1000,
        forceRefresh,
      }
    );
  }

  /**
   * Fetches real recently aired episodes with 15-minute caching and SWR background revalidation.
   */
  async getRecentAiring(page = 1, limit = 12): Promise<RecentAiredEpisodeItem[]> {
    const key = `anime:recent_airing:${page}:${limit}`;
    return cacheManager.getOrFetch<RecentAiredEpisodeItem[]>(
      key,
      async () => {
        const res = await this.safeFetch(`/anime/recent-airing?page=${page}&limit=${limit}`, {
          timeoutMs: 4000,
        });
        if (!res.ok) return [];
        const json = await res.json();
        return json.success && Array.isArray(json.data) ? json.data : [];
      },
      {
        ttlMs: 15 * 60 * 1000, // 15 minutes
        staleTtlMs: 30 * 60 * 1000, // 30 minutes SWR
        tags: ['recent-airing'],
      }
    );
  }

  /**
   * Fetches newly available episode notifications emitted by the schedule-driven sync engine.
   */
  async getRecentNotifications(limit = 20): Promise<EpisodeNotificationItem[]> {
    const key = `anime:notifications:recent:${limit}`;
    return cacheManager.getOrFetch<EpisodeNotificationItem[]>(
      key,
      async () => {
        const res = await this.safeFetch(`/anime/notifications/recent?limit=${limit}`, {
          timeoutMs: 4500,
        });
        if (!res.ok) return [];
        const json = await res.json();
        return json.success && Array.isArray(json.data) ? (json.data as EpisodeNotificationItem[]) : [];
      },
      {
        ttlMs: 2 * 60 * 1000,
        staleTtlMs: 5 * 60 * 1000,
        tags: ['notifications'],
      }
    );
  }

  /**
   * Returns locally persisted anime alert IDs (synced with backend when signed in).
   */
  getLocalSubscribedAlertIds(): number[] {
    try {
      const raw = localStorage.getItem('7anime:alerts:v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    } catch {
      return [];
    }
  }

  isAnimeAlertSubscribed(anilistId: number | string | undefined | null): boolean {
    const idNum = Number(anilistId);
    if (!Number.isInteger(idNum) || idNum <= 0) return false;
    return this.getLocalSubscribedAlertIds().includes(idNum);
  }

  async setAnimeAlertSubscribed(input: {
    anilistId: number;
    animeTitle: string;
    routeId: string;
    posterUrl?: string;
    enabled: boolean;
  }): Promise<boolean> {
    const current = new Set(this.getLocalSubscribedAlertIds());
    if (input.enabled) current.add(input.anilistId);
    else current.delete(input.anilistId);
    try {
      localStorage.setItem('7anime:alerts:v1', JSON.stringify(Array.from(current)));
    } catch {}

    if (this.authToken) {
      try {
        await this.safeFetch('/auth/alerts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
          timeoutMs: 4000,
        });
      } catch {
        // Local persistence still preserves subscription offline or on transient errors
      }
    }
    return input.enabled;
  }

  /**
   * Fetches weekly airing schedule between start and end UTC timestamps.
   */
  async getWeeklySchedule(
    start: number,
    end: number,
    page = 1,
    limit = 50
  ): Promise<WeeklyScheduleResponse> {
    const key = `anime:weekly-schedule:${start}:${end}:${page}:${limit}`;
    return cacheManager.getOrFetch<WeeklyScheduleResponse>(
      key,
      async () => {
        const res = await fetch(
          `${this.baseUrl}/anime/schedule?start=${start}&end=${end}&page=${page}&limit=${limit}`,
          { headers: this.getHeaders() }
        );
        if (!res.ok) {
          throw new Error(`Schedule fetch failed with status: ${res.status}`);
        }
        const json = await res.json();
        if (json.success && json.data) {
          return json.data as WeeklyScheduleResponse;
        }
        throw new Error(json.error || 'Failed to fetch schedule from backend');
      },
      {
        ttlMs: 10 * 60 * 1000, // 10 minutes
        staleTtlMs: 20 * 60 * 1000, // 20 minutes SWR
        tags: ['schedule'],
      }
    );
  }

  /**
   * Invalidate all cached data for a specific anime by AniList ID (detail, artwork, logo, episodes).
   */
  async invalidateAnime(anilistId: number | string): Promise<number> {
    return cacheManager.invalidateByTag(`anime:${anilistId}`);
  }

  /**
   * Invalidate search caches.
   */
  async invalidateSearch(): Promise<number> {
    return cacheManager.invalidateByPrefix('anime:search:');
  }

  /**
   * Fetches aggregated anime community data (external favourites, real 7Anime likes, and external text reviews).
   */
  async getAnimeCommunity(
    anilistId: number,
    malId?: number | null
  ): Promise<AnimeCommunityResponse | null> {
    if (!Number.isInteger(anilistId) || anilistId <= 0) return null;
    const qs =
      typeof malId === 'number' && Number.isInteger(malId) && malId > 0
        ? `?malId=${malId}`
        : '';
    const res = await this.safeFetch(`/anime/${anilistId}/community${qs}`, {
      cache: 'no-store',
      credentials: 'include',
      timeoutMs: 12000,
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.success && json.data ? (json.data as AnimeCommunityResponse) : null;
  }

  /**
   * Fetches external anime text reviews (AniList GraphQL; MAL limitation metadata).
   */
  async getAnimeReviews(
    anilistId: number,
    malId?: number | null,
    page = 1
  ): Promise<AnimeReviewsResponse | null> {
    if (!Number.isInteger(anilistId) || anilistId <= 0) return null;
    const params = new URLSearchParams({ page: String(Math.max(1, page)) });
    if (typeof malId === 'number' && Number.isInteger(malId) && malId > 0) {
      params.set('malId', String(malId));
    }
    const res = await this.safeFetch(`/anime/${anilistId}/reviews?${params.toString()}`, {
      timeoutMs: 10000,
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.success && json.data ? (json.data as AnimeReviewsResponse) : null;
  }

  /**
   * Fetches current 7Anime database like count and userLiked flag.
   */
  async getAnimeLikes(anilistId: number): Promise<AnimeLikeState | null> {
    if (!Number.isInteger(anilistId) || anilistId <= 0) return null;
    const res = await this.safeFetch(`/anime/${anilistId}/likes`, {
      cache: 'no-store',
      credentials: 'include',
      timeoutMs: 8000,
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.success && json.data ? (json.data as AnimeLikeState) : null;
  }

  /**
   * Likes an anime for the authenticated user (persisted in Supabase anime_likes).
   */
  async likeAnime(anilistId: number): Promise<AnimeLikeState> {
    const res = await this.safeAuthenticatedFetch(`/anime/${anilistId}/like`, {
      method: 'POST',
      credentials: 'include',
      timeoutMs: 8000,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json.data) {
      throw new ApiRequestError(
        json?.error || json?.message || `Like failed (HTTP ${res.status})`,
        res.status,
        typeof json?.errorCode === 'string' ? json.errorCode : undefined
      );
    }
    return json.data as AnimeLikeState;
  }

  /**
   * Removes the authenticated user's like for an anime.
   */
  async unlikeAnime(anilistId: number): Promise<AnimeLikeState> {
    const res = await this.safeAuthenticatedFetch(`/anime/${anilistId}/like`, {
      method: 'DELETE',
      credentials: 'include',
      timeoutMs: 8000,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json.data) {
      throw new ApiRequestError(
        json?.error || json?.message || `Unlike failed (HTTP ${res.status})`,
        res.status,
        typeof json?.errorCode === 'string' ? json.errorCode : undefined
      );
    }
    return json.data as AnimeLikeState;
  }

  /**
   * Fetches backend Web Push / VAPID readiness & public key (requires auth).
   */
  async getVapidPublicKeyStatus(): Promise<VapidPublicKeyStatus> {
    const res = await this.safeFetch('/notifications/push/vapid-public-key', {
      cache: 'no-store',
      credentials: 'include',
      timeoutMs: 6000,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json.data) {
      throw new ApiRequestError(
        json?.message || json?.error || `Failed to load push config (HTTP ${res.status})`,
        res.status
      );
    }
    return json.data as VapidPublicKeyStatus;
  }

  /**
   * Lists the authenticated user's registered Web Push devices.
   */
  async listPushSubscriptions(tokenOverride?: string | null): Promise<PushSubscriptionSummary[]> {
    const headers: Record<string, string> = {};
    if (tokenOverride) {
      headers.Authorization = `Bearer ${tokenOverride}`;
    }
    const res = await this.safeFetch('/notifications/push/subscriptions', {
      headers,
      cache: 'no-store',
      credentials: 'include',
      timeoutMs: 6000,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !Array.isArray(json.data)) {
      throw new ApiRequestError(
        json?.message || json?.error || `Failed to list push subscriptions (HTTP ${res.status})`,
        res.status
      );
    }
    return json.data as PushSubscriptionSummary[];
  }

  /**
   * Registers or refreshes the current browser's Web Push subscription for req.user.id.
   */
  async registerPushSubscription(input: RegisterPushSubscriptionInput): Promise<PushSubscriptionSummary> {
    const res = await this.safeFetch('/notifications/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(input),
      timeoutMs: 8000,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json.data) {
      throw new ApiRequestError(
        json?.message || json?.error || `Push subscription registration failed (HTTP ${res.status})`,
        res.status,
        typeof json?.error === 'string' ? json.error : undefined
      );
    }
    return json.data as PushSubscriptionSummary;
  }

  /**
   * Removes a registered Web Push device owned by the authenticated user.
   */
  async deletePushSubscription(subscriptionId: string, tokenOverride?: string | null): Promise<boolean> {
    const headers: Record<string, string> = {};
    if (tokenOverride) {
      headers.Authorization = `Bearer ${tokenOverride}`;
    }
    const res = await this.safeFetch(`/notifications/push/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      method: 'DELETE',
      headers,
      credentials: 'include',
      cache: 'no-store',
      timeoutMs: 6000,
    });
    if (res.status === 404) {
      return false;
    }
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new ApiRequestError(
        json?.message || json?.error || `Failed to delete push subscription (HTTP ${res.status})`,
        res.status
      );
    }
    return true;
  }

  /**
   * Sends a user-triggered test Web Push notification to the caller's enabled devices.
   */
  async sendTestPushNotification(): Promise<{ success: boolean; message: string; sent: number }> {
    const res = await this.safeFetch('/notifications/push/test', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      timeoutMs: 10000,
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new ApiRequestError(
        json?.message || json?.error || `Test notification failed (HTTP ${res.status})`,
        res.status,
        typeof json?.error === 'string' ? json.error : undefined
      );
    }
    return {
      success: Boolean(json?.success),
      message: String(json?.message || 'Test notification dispatched.'),
      sent: Number(json?.data?.sent ?? 0),
    };
  }

  /**
   * Clears all cached application data.
   */
  async clearAllCache(): Promise<void> {
    return cacheManager.clear();
  }
}

export const apiClient = new ApiClient();
