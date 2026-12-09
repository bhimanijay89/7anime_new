import { Request, Response } from 'express';
import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { episodeSyncStore } from '../services/sync/episode-sync.store.js';
import { supabaseService, SupabaseQueryError } from '../services/supabase/supabase.service.js';
import { mailerService } from '../services/mail/mailer.service.js';
import {
  AuthenticatedRequest,
  extractBearerToken,
  extractCookie,
  isUserEmailVerified,
} from '../middleware/auth.middleware.js';
import {
  authStore,
  type OAuthStateRecord,
  type AuthTicketRecord,
  STATE_TTL_SECONDS,
  TICKET_TTL_SECONDS,
} from '../services/auth/auth-store.service.js';
import {
  authRateLimiter,
  getTrustedClientIp,
  type AuthRateLimitAction,
} from '../services/auth/rate-limiter.service.js';

export { STATE_TTL_SECONDS, TICKET_TTL_SECONDS, authStore };
export type { OAuthStateRecord, AuthTicketRecord };

// Backwards-compatible map aliases backed by authStore
export const oauthStateMap = authStore.localOAuthStateMap;
export const authTicketMap = authStore.localAuthTicketMap;

/**
 * Returns auth subsystem status (Supabase GoTrue, SMTP, Google OAuth).
 */
export async function getAuthStatus(req: Request, res: Response) {
  const supabaseHealth = await supabaseService.checkHealth();
  const smtpHealth = await mailerService.verifyConnection();

  return res.json({
    success: true,
    data: {
      supabase: supabaseHealth,
      smtp: {
        configured: Boolean(config.smtpHost && config.smtpUser && config.smtpPassword),
        connected: smtpHealth.success,
        host: config.smtpHost,
        port: config.smtpPort,
        error: smtpHealth.error,
      },
      googleLogin: {
        configured: Boolean(config.googleAuthClientId && config.googleAuthClientSecret),
        redirectUriConfigured: Boolean(config.googleAuthRedirectUri),
      },
      googleOAuth: {
        configured: Boolean(config.googleAuthClientId && config.googleAuthClientSecret),
        redirectUriConfigured: Boolean(config.googleAuthRedirectUri),
      },
      gmailMailer: {
        configured: Boolean(config.gmailUser && config.gmailRefreshToken),
        oauthClientConfigured: Boolean(config.googleClientId && config.googleClientSecret),
        redirectUriConfigured: Boolean(config.googleRedirectUri),
        note: 'Dedicated Gmail Mailer OAuth client credentials.',
      },
      gmailOAuth: {
        configured: Boolean(config.gmailUser && config.gmailRefreshToken),
        note: 'Separate from SMTP transport. Used if Google API consent refresh is active.',
      },
    },
  });
}

function decodeIdTokenClaims(jwt: string): { email_verified?: unknown } | null {
  const parts = typeof jwt === 'string' ? jwt.split('.') : [];
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as { email_verified?: unknown };
  } catch {
    return null;
  }
}

export async function checkUsernameAvailability(req: Request, res: Response) {
  const raw = typeof req.query.username === 'string' ? req.query.username.trim() : '';
  if (!raw || raw.length < 3 || raw.length > 30 || !/^[a-zA-Z0-9_]+$/.test(raw)) {
    return res.status(400).json({
      success: false,
      error: 'Username must be 3-30 characters and contain only letters, numbers, and underscores.',
    });
  }

  const result = await supabaseService.checkUsernameAvailable(raw);
  return res.json({
    success: true,
    available: result.available,
    ...(result.checkSkipped ? { checkSkipped: true } : {}),
  });
}
export function getClientAuthConfig(req: Request, res: Response) {
  return res.json({
    success: true,
    data: {
      googleOAuthEnabled: Boolean(config.googleAuthClientId),
      supabaseUrl: config.supabaseUrl || null,
      supabasePublishableKey: config.supabasePublishableKey || null,
      publicLogoUrl: config.publicLogoUrl,
    },
  });
}

/**
 * Resolves the Google OAuth redirect URI with priority:
 * 1. Explicitly configured GOOGLE_REDIRECT_URI environment variable
 * 2. Inferred from request host & protocol (accounting for reverse proxies)
 */
export function resolveGoogleAuthRedirectUri(req: Request): string {
  if (config.googleAuthRedirectUri) {
    return config.googleAuthRedirectUri;
  }
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3001';
  return `${protocol}://${host}/api/auth/google/callback`;
}

// Backward-compatible alias for existing imports
export const resolveGoogleRedirectUri = resolveGoogleAuthRedirectUri;

export function isAllowedClientOrigin(origin: string): boolean {
  if (config.corsOrigins.includes(origin)) return true;
  if (
    config.nodeEnv !== 'production' &&
    (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:'))
  ) {
    return true;
  }
  return false;
}

function extractValidatedOrigin(candidate?: string | null): string | null {
  if (!candidate || typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  try {
    const origin = new URL(trimmed).origin;
    return isAllowedClientOrigin(origin) ? origin : null;
  } catch {
    return null;
  }
}

export function encodeOAuthState(nonce: string, clientOrigin: string): string {
  const encodedOrigin = Buffer.from(clientOrigin, 'utf8').toString('base64url');
  return `${nonce}.${encodedOrigin}`;
}

export function decodeOriginFromOAuthState(stateParam?: string | null): string | null {
  if (!stateParam || typeof stateParam !== 'string') return null;
  const trimmed = stateParam.trim();
  if (!trimmed) return null;

  // 1. Direct URL value (e.g. legacy test or explicit origin query)
  const direct = extractValidatedOrigin(trimmed);
  if (direct) return direct;

  // 2. `<nonce>.<base64url(origin)>` format set by initiateGoogleOAuth / getGoogleOAuthUrl
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
    try {
      const decoded = Buffer.from(trimmed.slice(dotIdx + 1), 'base64url').toString('utf8');
      const fromSuffix = extractValidatedOrigin(decoded);
      if (fromSuffix) return fromSuffix;
      const parsed = JSON.parse(decoded) as { origin?: unknown };
      if (typeof parsed?.origin === 'string') {
        const fromJson = extractValidatedOrigin(parsed.origin);
        if (fromJson) return fromJson;
      }
    } catch {
      // Ignore malformed state suffix
    }
  }

  return null;
}

/**
 * Validates a client redirect URI against allowed origins (CORS origins & localhost in dev)
 * to prevent open-redirect vulnerabilities.
 */
export function resolveClientRedirectOrigin(req: Request): string {
  const query = req.query as Record<string, unknown> | undefined;
  const referer =
    typeof req.headers?.referer === 'string'
      ? req.headers.referer
      : typeof req.get === 'function'
        ? req.get('referer')
        : undefined;
  const originHeader = typeof req.headers?.origin === 'string' ? req.headers.origin : undefined;

  const candidates = [
    typeof query?.redirect === 'string' ? query.redirect : undefined,
    typeof query?.origin === 'string' ? query.origin : undefined,
    typeof query?.state === 'string' ? decodeOriginFromOAuthState(query.state) || query.state : undefined,
    referer,
    originHeader,
  ];

  for (const candidate of candidates) {
    const validated = extractValidatedOrigin(candidate);
    if (validated) return validated;
  }

  return config.corsOrigins[0] || 'https://www.7anime.qd.je';
}

/**
 * Direct top-level navigation entrypoint for Google OAuth:
 * Sets the browser-bound oauth_state cookie on the backend domain (first-party context)
 * and 302 redirects directly to Google's consent screen.
 * Avoids third-party cookie blocking in browsers with ITP or partitioned cookies.
 */
export async function initiateGoogleOAuth(req: Request, res: Response) {
  const clientOrigin = resolveClientRedirectOrigin(req);

  if (!config.googleAuthClientId) {
    const errMsg = 'Google Login is not configured on this server (missing GOOGLE_AUTH_CLIENT_ID).';
    if (req.headers.accept?.includes('application/json')) {
      return res.status(503).json({ success: false, error: errMsg });
    }
    return res.redirect(`${clientOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
  }

  const nonce = crypto.randomBytes(32).toString('hex');
  const stateToken = encodeOAuthState(nonce, clientOrigin);
  const record: OAuthStateRecord = {
    nonce: stateToken,
    clientOrigin,
    createdAt: Date.now(),
  };

  try {
    await authStore.saveOAuthState(stateToken, record, STATE_TTL_SECONDS);
  } catch (err) {
    console.error('[GoogleOAuth] Failed to persist OAuth state to Redis:', (err as Error).message);
    const errMsg = 'Authentication service temporarily unavailable.';
    if (req.headers.accept?.includes('application/json')) {
      return res.status(503).json({ success: false, error: errMsg });
    }
    return res.redirect(`${clientOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
  }

  const isProd = config.nodeEnv === 'production';
  res.cookie('oauth_state', stateToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: STATE_TTL_SECONDS * 1000,
    path: '/api/auth',
  });

  const redirectUri = resolveGoogleRedirectUri(req);
  const rootUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
  const options: Record<string, string> = {
    redirect_uri: redirectUri,
    client_id: config.googleAuthClientId,
    access_type: 'offline',
    response_type: 'code',
    prompt: 'consent',
    scope: [
      'openid',
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://www.googleapis.com/auth/userinfo.email',
    ].join(' '),
    state: stateToken,
  };

  const qs = new URLSearchParams(options).toString();
  return res.redirect(`${rootUrl}?${qs}`);
}

/**
 * Generates the Google OAuth authorization URL for frontend redirects.
 * Generates an unguessable cryptographic nonce, binds it to an HTTP-only cookie,
 * registers in distributed Redis store, and sets the state parameter for CSRF and replay protection.
 */
export async function getGoogleOAuthUrl(req: Request, res: Response) {
  if (!config.googleAuthClientId) {
    return res.status(503).json({
      success: false,
      error: 'Google Login is not configured on this server (missing GOOGLE_AUTH_CLIENT_ID).',
    });
  }

  const redirectUri = resolveGoogleRedirectUri(req);
  const clientOrigin = resolveClientRedirectOrigin(req);
  const nonce = crypto.randomBytes(32).toString('hex');
  const stateToken = encodeOAuthState(nonce, clientOrigin);

  const record: OAuthStateRecord = {
    nonce: stateToken,
    clientOrigin,
    createdAt: Date.now(),
  };

  try {
    await authStore.saveOAuthState(stateToken, record, STATE_TTL_SECONDS);
  } catch (err) {
    console.error('[GoogleOAuth] Failed to persist OAuth state to Redis:', (err as Error).message);
    return res.status(503).json({
      success: false,
      error: 'Authentication service temporarily unavailable.',
    });
  }

  const isProd = config.nodeEnv === 'production';
  res.cookie('oauth_state', stateToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: STATE_TTL_SECONDS * 1000,
    path: '/api/auth',
  });

  const rootUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
  const options: Record<string, string> = {
    redirect_uri: redirectUri,
    client_id: config.googleAuthClientId,
    access_type: 'offline',
    response_type: 'code',
    prompt: 'consent',
    scope: [
      'openid',
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://www.googleapis.com/auth/userinfo.email',
    ].join(' '),
    state: stateToken,
  };

  const qs = new URLSearchParams(options).toString();
  return res.json({
    success: true,
    url: `${rootUrl}?${qs}`,
  });
}

/**
 * Handles Google OAuth 2.0 callback:
 * 1. Strictly validates presence of browser cookie and match with OAuth state parameter (CSRF defense)
 * 2. Atomically consumes and deletes single-use state from distributed Redis store (anti-replay)
 * 3. Exchanges authorization code for Google ID token and access token
 * 4. Uses Supabase Auth's native signInWithIdToken to establish a genuine Supabase session
 * 5. Generates a short-lived (60s), single-use authorization ticket in Redis for cross-origin SPA delivery
 * 6. Safely redirects browser to frontend with auth_ticket parameter
 */
export async function handleGoogleOAuthCallback(req: Request, res: Response) {
  const { code, error, error_description, state } = req.query;
  const stateParam = typeof state === 'string' ? state.trim() : null;
  const fallbackOrigin =
    decodeOriginFromOAuthState(stateParam) ||
    resolveClientRedirectOrigin(req);
  const isProd = config.nodeEnv === 'production';
  const cookieClearOpts = {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? ('none' as const) : ('lax' as const),
    path: '/api/auth',
  };

  // 1. Strict State & Cookie Validation (CSRF & Replay Defense)
  const cookieState = extractCookie(req, 'oauth_state');

  // Strict Requirement 1: oauth_state cookie MUST be present
  if (!cookieState) {
    if (stateParam) {
      await authStore.deleteOAuthState(stateParam).catch(() => {});
    }
    const errMsg = 'OAuth state cookie is missing. Authentication must be initiated from the same browser.';
    if (req.headers.accept?.includes('application/json')) {
      return res.status(400).json({ success: false, error: errMsg });
    }
    return res.redirect(`${fallbackOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
  }

  // Strict Requirement 2: state query parameter MUST be present
  if (!stateParam) {
    res.clearCookie('oauth_state', cookieClearOpts);
    const errMsg = 'OAuth state parameter is missing from callback.';
    if (req.headers.accept?.includes('application/json')) {
      return res.status(400).json({ success: false, error: errMsg });
    }
    return res.redirect(`${fallbackOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
  }

  // Strict Requirement 3: Cookie value MUST match state parameter
  if (cookieState !== stateParam) {
    res.clearCookie('oauth_state', cookieClearOpts);
    await authStore.deleteOAuthState(stateParam).catch(() => {});
    const errMsg = 'OAuth state mismatch between browser cookie and query parameter.';
    if (req.headers.accept?.includes('application/json')) {
      return res.status(400).json({ success: false, error: errMsg });
    }
    return res.redirect(`${fallbackOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
  }

  // 2. Atomic Single-Use State Retrieval & Consumption from Redis
  let stateRecord: OAuthStateRecord | null = null;
  try {
    stateRecord = await authStore.getDelOAuthState(stateParam);
  } catch (err) {
    console.error('[GoogleOAuth] Redis state retrieval error:', (err as Error).message);
    res.clearCookie('oauth_state', cookieClearOpts);
    const errMsg = 'Authentication service temporarily unavailable.';
    if (req.headers.accept?.includes('application/json')) {
      return res.status(503).json({ success: false, error: errMsg });
    }
    return res.redirect(`${fallbackOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
  }

  // State cookie is consumed and cleared immediately
  res.clearCookie('oauth_state', cookieClearOpts);

  if (!stateRecord) {
    const errMsg = 'OAuth state is invalid, expired, or has already been consumed.';
    if (req.headers.accept?.includes('application/json')) {
      return res.status(400).json({ success: false, error: errMsg });
    }
    return res.redirect(`${fallbackOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
  }

  const targetOrigin =
    extractValidatedOrigin(stateRecord.clientOrigin) || fallbackOrigin;

  // 3. Handle OAuth Provider Error (e.g. user denied consent: access_denied)
  if (error) {
    const errorMsg = String(error_description || error);
    console.warn('[GoogleOAuth] Provider returned authorization error:', errorMsg);

    if (req.headers.accept?.includes('application/json')) {
      return res.status(400).json({ success: false, error: errorMsg });
    }
    return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent(errorMsg)}`);
  }

  if (!code || typeof code !== 'string') {
    if (req.headers.accept?.includes('application/json')) {
      return res.status(400).json({ success: false, error: 'Authorization code is missing from callback.' });
    }
    return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent('Authorization code is missing from Google callback.')}`);
  }

  if (!config.googleAuthClientId || !config.googleAuthClientSecret) {
    const msg = 'Google Login credentials not configured on backend (missing GOOGLE_AUTH_CLIENT_ID or GOOGLE_AUTH_CLIENT_SECRET).';
    if (req.headers.accept?.includes('application/json')) {
      return res.status(503).json({ success: false, error: msg });
    }
    return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent(msg)}`);
  }

  const redirectUri = resolveGoogleRedirectUri(req);

  try {
    // 4. Exchange authorization code for Google tokens
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        code,
        client_id: config.googleAuthClientId,
        client_secret: config.googleAuthClientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    if (!tokenRes.ok) {
      const tokenErr = await tokenRes.text();
      console.error('[GoogleOAuth] Token exchange failed:', tokenRes.status, tokenErr);
      const errMsg = 'Failed to exchange authorization code with Google.';
      if (req.headers.accept?.includes('application/json')) {
        return res.status(401).json({ success: false, error: errMsg });
      }
      return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string; id_token?: string };
    if (!tokenData.id_token) {
      const errMsg = 'Google OAuth response did not contain an id_token.';
      if (req.headers.accept?.includes('application/json')) {
        return res.status(401).json({ success: false, error: errMsg });
      }
      return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
    }

    const googleClaims = decodeIdTokenClaims(tokenData.id_token);
    if (googleClaims?.email_verified !== true) {
      const errMsg = 'Your Google account email address must be verified before signing in.';
      if (req.headers.accept?.includes('application/json')) {
        return res.status(401).json({ success: false, error: errMsg });
      }
      return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
    }

    // 5. Authenticate with Supabase Auth using native signInWithIdToken
    if (!supabaseService.isReady()) {
      const errMsg = 'Supabase client is not initialized on backend.';
      if (req.headers.accept?.includes('application/json')) {
        return res.status(503).json({ success: false, error: errMsg });
      }
      return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
    }

    const { data: supaAuthData, error: supaAuthError } = await supabaseService.getClient()!.auth.signInWithIdToken({
      provider: 'google',
      token: tokenData.id_token,
      access_token: tokenData.access_token,
    });

    if (supaAuthError || !supaAuthData?.session || !supaAuthData?.user) {
      console.error('[GoogleOAuth] Supabase signInWithIdToken error:', supaAuthError);
      let errMsg = supaAuthError?.message || 'Failed to establish Supabase session from Google identity.';
      if (supaAuthError?.code === 'provider_disabled') {
        errMsg = 'Google authentication provider is not enabled in the Supabase project dashboard (Auth -> Providers -> Google).';
      }
      if (req.headers.accept?.includes('application/json')) {
        return res.status(401).json({ success: false, error: errMsg });
      }
      return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
    }

    if (!isUserEmailVerified(supaAuthData.user)) {
      const errMsg = 'Your Google email identity is not verified.';
      if (req.headers.accept?.includes('application/json')) {
        return res.status(401).json({ success: false, error: errMsg });
      }
      return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent(errMsg)}`);
    }

    const supaSession = supaAuthData.session;
    const supaUser = supaAuthData.user;

    // 6. Ensure profile exists for verified Google identity without overwriting existing customizations
    await supabaseService.ensureProfileForVerifiedUser(supaUser, supaSession.access_token).catch((err) => {
      console.warn('[GoogleOAuth] Non-blocking profile ensure warning:', err);
    });

    const derivedUsername =
      (supaUser.user_metadata?.full_name as string) ||
      (supaUser.user_metadata?.name as string) ||
      (supaUser.email ? supaUser.email.split('@')[0] : 'GoogleUser');

    // 7. Store single-use authorization ticket in Redis (60-second TTL)
    const authTicket = crypto.randomBytes(32).toString('hex');
    const ticketRecord: AuthTicketRecord = {
      ticket: authTicket,
      session: {
        access_token: supaSession.access_token,
        refresh_token: supaSession.refresh_token,
        expires_at: supaSession.expires_at,
        expires_in: supaSession.expires_in,
        token_type: supaSession.token_type,
        user: {
          id: supaUser.id,
          email: supaUser.email,
          createdAt: supaUser.created_at,
          email_confirmed_at: supaUser.email_confirmed_at ?? null,
          app_metadata: supaUser.app_metadata,
          user_metadata: supaUser.user_metadata,
        },
      },
      createdAt: Date.now(),
    };

    await authStore.saveAuthTicket(authTicket, ticketRecord, TICKET_TTL_SECONDS);

    // 8. Set HTTP-only access cookie as defense-in-depth (short-lived access token only; refresh lives in Supabase browser persistence)
    res.cookie('sevenanime_token', supaSession.access_token, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      maxAge: (supaSession.expires_in && supaSession.expires_in > 0 ? supaSession.expires_in : 3600) * 1000,
      path: '/',
    });

    // 9. Redirect browser to frontend SPA with single-use ticket
    if (req.headers.accept?.includes('application/json')) {
      return res.json({
        success: true,
        session: {
          access_token: supaSession.access_token,
          refresh_token: supaSession.refresh_token,
          expires_at: supaSession.expires_at,
          user: {
            id: supaUser.id,
            email: supaUser.email,
            username: derivedUsername,
          },
        },
      });
    }

    return res.redirect(`${targetOrigin}/?auth_ticket=${authTicket}`);
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[GoogleOAuth] Unexpected error during callback processing:', errorMsg);
    if (req.headers.accept?.includes('application/json')) {
      return res.status(500).json({ success: false, error: 'Internal OAuth callback processing error' });
    }
    return res.redirect(`${targetOrigin}/?auth_error=${encodeURIComponent('Internal error during Google sign-in.')}`);
  }
}

/**
 * Exchanges a single-use authorization ticket for an active Supabase session.
 * Protects against cross-origin cookie restrictions and token leakage in URL history.
 * Atomically consumes and invalidates ticket in Redis (GETDEL) to prevent replay attacks.
 */
export async function exchangeAuthTicket(req: Request, res: Response) {
  const { ticket } = req.body || {};
  if (!ticket || typeof ticket !== 'string') {
    return res.status(400).json({ success: false, error: 'Authorization ticket is required.' });
  }

  let entry: AuthTicketRecord | null = null;
  try {
    entry = await authStore.getDelAuthTicket(ticket.trim());
  } catch (err) {
    console.error('[Auth] Redis ticket exchange error:', (err as Error).message);
    return res.status(503).json({
      success: false,
      error: 'Authentication service temporarily unavailable.',
    });
  }

  if (!entry) {
    return res.status(401).json({
      success: false,
      error: 'Invalid, expired, or already consumed authorization ticket.',
    });
  }

  if (entry.session.access_token && typeof res.cookie === 'function') {
    const isProd = config.nodeEnv === 'production';
    res.cookie('sevenanime_token', entry.session.access_token, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      maxAge: (entry.session.expires_in || 3600) * 1000,
      path: '/',
    });
  }

  return res.json({
    success: true,
    session: entry.session,
  });
}

/**
 * Refreshes an expired Supabase session using the refresh token.
 */
export async function refreshSession(req: Request, res: Response) {
  const { refresh_token } = req.body || {};
  if (!refresh_token || typeof refresh_token !== 'string') {
    return res.status(400).json({ success: false, error: 'Refresh token is required.' });
  }

  const sb = getGatewaySupabaseClient();
  if (!supabaseService.isReady() || !sb) {
    return res.status(503).json({ success: false, error: 'Supabase client is not initialized.' });
  }

  try {
    const { data, error } = await sb.auth.refreshSession({
      refresh_token: refresh_token.trim(),
    });

    if (error || !data.session) {
      return res.status(401).json({ success: false, error: error?.message || 'Failed to refresh Supabase session.' });
    }

    const isProd = config.nodeEnv === 'production';
    res.cookie('sevenanime_token', data.session.access_token, {
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      path: '/',
      maxAge: (data.session.expires_in && data.session.expires_in > 0 ? data.session.expires_in : 3600) * 1000,
    });

    return res.json({
      success: true,
      session: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_at: data.session.expires_at,
        expires_in: data.session.expires_in,
        token_type: data.session.token_type,
        user: data.session.user,
      },
    });
  } catch (err: unknown) {
    return res.status(500).json({ success: false, error: 'Internal error during session refresh.' });
  }
}

/**
 * Server-side logout: clears session cookies and signs out of Supabase GoTrue.
 */
export async function logout(req: Request, res: Response) {
  const token = extractBearerToken(req);

  const isProd = config.nodeEnv === 'production';
  const cookieOptions = {
    httpOnly: true,
    secure: isProd,
    sameSite: (isProd ? 'none' : 'lax') as 'none' | 'lax',
    path: '/',
  };

  res.clearCookie('sevenanime_token', cookieOptions);
  res.clearCookie('sb-access-token', cookieOptions);
  res.clearCookie('oauth_state', {
    httpOnly: true,
    secure: isProd,
    sameSite: (isProd ? 'none' : 'lax') as 'none' | 'lax',
    path: '/api/auth',
  });

  if (token) {
    supabaseService.invalidateUserToken(token);
    if (supabaseService.isReady()) {
      try {
        await supabaseService.getClient()!.auth.signOut();
      } catch {}
    }
  }

  return res.json({
    success: true,
    message: 'Logged out successfully.',
  });
}

/**
 * Non-failing session probe for browser startup: returns HTTP 200 `{ authenticated: false }`
 * for guests (or unverified sessions) so unauthenticated visitors never trigger spurious 401s,
 * while hydrating valid verified sessions from Bearer tokens or HttpOnly cookies.
 */
export async function getSessionState(req: AuthenticatedRequest, res: Response) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Vary', 'Cookie, Authorization');

  if (!req.user) {
    return res.json({
      success: true,
      authenticated: false,
      data: null,
    });
  }

  const profile = await supabaseService.getUserProfile(req.user, req.accessToken);
  return res.json({
    success: true,
    authenticated: true,
    data: {
      user: {
        id: req.user.id,
        email: req.user.email,
        createdAt: req.user.created_at,
        email_confirmed_at: req.user.email_confirmed_at ?? null,
        app_metadata: req.user.app_metadata,
        user_metadata: req.user.user_metadata,
      },
      profile,
    },
  });
}

/**
 * Returns the currently authenticated user's profile.
 */
export async function getMe(req: AuthenticatedRequest, res: Response) {
  if (!req.user) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const profile = await supabaseService.getUserProfile(req.user, req.accessToken);
  return res.json({
    success: true,
    data: {
      user: {
        id: req.user.id,
        email: req.user.email,
        createdAt: req.user.created_at,
        email_confirmed_at: req.user.email_confirmed_at ?? null,
        app_metadata: req.user.app_metadata,
        user_metadata: req.user.user_metadata,
      },
      profile,
    },
  });
}

const VALID_AVATAR_DECORATIONS = new Set([
  'none',
  'neon_halo', 'ember_crown', 'sakura_drift', 'frostbite', 'lucky_clover',
  'thunderstrike', 'heartbeat', 'neko_ears', 'victory_laurel', 'starlight',
  'pumpkin_night', 'frosty_hat', 'spring_bloom',
  'butterflies', 'bubbles', 'melody',
  'cyber_ring', 'crescent_night',
  'kitsune', 'angel_halo', 'devil_horns', 'jade_dragon',
  'royal_crown',
  // Backwards compatibility legacy frames
  'crown', 'celestial', 'crimson', 'neon',
]);

const VALID_BANNER_EFFECTS = new Set([
  'none',
  'sakura', 'snowfall', 'night_sky', 'fireflies', 'aurora',
  'embers', 'hearts', 'confetti',
  'neon_rain', 'autumn_leaves',
  'bubbles', 'fireworks', 'thunderstorm',
  'code_rain',
  // Backwards compatibility legacy aliases
  'snow', 'stars',
]);

const AVATAR_DECORATION_REQUIREMENTS: Record<string, { type: 'free' | 'level' | 'seasonal' | 'vip'; level?: number; months?: number[] }> = {
  'none': { type: 'free' },
  'neon_halo': { type: 'free' },
  'ember_crown': { type: 'free' },
  'sakura_drift': { type: 'free' },
  'frostbite': { type: 'free' },
  'lucky_clover': { type: 'free' },
  'thunderstrike': { type: 'free' },
  'heartbeat': { type: 'free' },
  'neko_ears': { type: 'free' },
  'victory_laurel': { type: 'free' },
  'starlight': { type: 'free' },
  'pumpkin_night': { type: 'seasonal', months: [9] }, // October (0-indexed)
  'frosty_hat': { type: 'seasonal', months: [11, 0, 1] }, // Dec-Feb
  'spring_bloom': { type: 'seasonal', months: [2, 3, 4] }, // Mar-May
  'butterflies': { type: 'level', level: 1 },
  'bubbles': { type: 'level', level: 1 },
  'melody': { type: 'level', level: 2 },
  'cyber_ring': { type: 'level', level: 3 },
  'crescent_night': { type: 'level', level: 3 },
  'kitsune': { type: 'level', level: 5 },
  'angel_halo': { type: 'level', level: 5 },
  'devil_horns': { type: 'level', level: 5 },
  'jade_dragon': { type: 'level', level: 10 },
  'royal_crown': { type: 'vip' },
  'crown': { type: 'vip' },
  'celestial': { type: 'free' },
  'crimson': { type: 'free' },
  'neon': { type: 'free' },
};

const BANNER_EFFECT_REQUIREMENTS: Record<string, { type: 'free' | 'level' | 'vip'; level?: number }> = {
  'none': { type: 'free' },
  'sakura': { type: 'free' },
  'snowfall': { type: 'free' },
  'snow': { type: 'free' },
  'night_sky': { type: 'free' },
  'stars': { type: 'free' },
  'fireflies': { type: 'free' },
  'aurora': { type: 'free' },
  'embers': { type: 'free' },
  'hearts': { type: 'free' },
  'confetti': { type: 'free' },
  'neon_rain': { type: 'free' },
  'autumn_leaves': { type: 'free' },
  'bubbles': { type: 'level', level: 2 },
  'fireworks': { type: 'level', level: 5 },
  'thunderstorm': { type: 'level', level: 5 },
  'code_rain': { type: 'vip' },
};

function isCosmeticAllowed(
  reqMeta: { type: 'free' | 'level' | 'seasonal' | 'vip'; level?: number; months?: number[] } | undefined,
  isVip: boolean,
  userLevel: number
): boolean {
  if (!reqMeta) return true;
  if (isVip) return true;
  if (reqMeta.type === 'free') return true;
  if (reqMeta.type === 'level') return userLevel >= (reqMeta.level ?? 1);
  if (reqMeta.type === 'seasonal') {
    const currentMonth = new Date().getMonth();
    return Boolean(reqMeta.months && reqMeta.months.includes(currentMonth));
  }
  if (reqMeta.type === 'vip') return isVip;
  return false;
}

/**
 * Updates the user's profile.
 */
export async function updateProfile(req: AuthenticatedRequest, res: Response) {
  if (!req.user) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const {
    username,
    displayName,
    avatarUrl,
    bio,
    avatarDecoration,
    bannerEffect,
    bannerUrl,
    banner,
    frameStyle,
  } = req.body;

  const effectiveBannerUrl = bannerUrl || banner;

  const isVip = Boolean(
    req.user.user_metadata?.isVip ||
    req.user.user_metadata?.vip ||
    req.user.app_metadata?.isVip ||
    req.user.app_metadata?.claims_admin
  );

  const userLevel = typeof req.user.user_metadata?.level === 'number'
    ? req.user.user_metadata.level
    : 0; // Default to Level 0 until a verified progression system exists

  const normalizedAvatarDeco = typeof avatarDecoration === 'string'
    ? avatarDecoration.replace(/-/g, '_')
    : avatarDecoration;

  const normalizedBannerEffect = typeof bannerEffect === 'string'
    ? bannerEffect.replace(/-/g, '_')
    : bannerEffect;

  // Validate avatar decoration if provided
  if (normalizedAvatarDeco !== undefined && normalizedAvatarDeco !== null) {
    if (typeof normalizedAvatarDeco !== 'string' || !VALID_AVATAR_DECORATIONS.has(normalizedAvatarDeco)) {
      return res.status(400).json({
        success: false,
        error: `Invalid avatar decoration: "${avatarDecoration}". Must be a valid cosmetic ID.`,
      });
    }

    const reqMeta = AVATAR_DECORATION_REQUIREMENTS[normalizedAvatarDeco];
    if (!isCosmeticAllowed(reqMeta, isVip, userLevel)) {
      return res.status(403).json({
        success: false,
        error: `Avatar decoration "${avatarDecoration}" is locked for your current level or membership.`,
      });
    }
  }

  // Validate banner effect if provided
  if (normalizedBannerEffect !== undefined && normalizedBannerEffect !== null) {
    if (typeof normalizedBannerEffect !== 'string' || !VALID_BANNER_EFFECTS.has(normalizedBannerEffect)) {
      return res.status(400).json({
        success: false,
        error: `Invalid banner effect: "${bannerEffect}". Must be a valid banner effect ID.`,
      });
    }

    const reqMeta = BANNER_EFFECT_REQUIREMENTS[normalizedBannerEffect];
    if (!isCosmeticAllowed(reqMeta, isVip, userLevel)) {
      return res.status(403).json({
        success: false,
        error: `Banner effect "${bannerEffect}" is locked for your current level or membership.`,
      });
    }
  }

  // Validate bannerUrl if provided
  if (effectiveBannerUrl !== undefined && effectiveBannerUrl !== null) {
    if (typeof effectiveBannerUrl !== 'string') {
      return res.status(400).json({ success: false, error: 'bannerUrl must be a string' });
    }
    const trimmedBanner = effectiveBannerUrl.trim();
    if (trimmedBanner.length > 7 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: 'bannerUrl exceeds maximum permitted size (5MB)' });
    }
    if (trimmedBanner.toLowerCase().startsWith('javascript:')) {
      return res.status(400).json({ success: false, error: 'Invalid bannerUrl protocol' });
    }
  }

  const result = await supabaseService.upsertUserProfile(
    {
      id: req.user.id,
      email: req.user.email,
      username,
      displayName,
      avatarUrl,
      bio,
      avatarDecoration: normalizedAvatarDeco || undefined,
      bannerEffect: normalizedBannerEffect || undefined,
      bannerUrl: effectiveBannerUrl || undefined,
      frameStyle: frameStyle || undefined,
    },
    req.accessToken
  );

  if (!result.success) {
    const statusCode = result.error === 'Username is already taken.' ? 409 : 500;
    return res.status(statusCode).json({ success: false, error: result.error });
  }

  return res.json({ success: true, message: 'Profile updated successfully' });
}

/**
 * Gets user watchlist.
 */
export async function getWatchlist(req: AuthenticatedRequest, res: Response) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Vary', 'Cookie, Authorization');

  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  try {
    const watchlist = await supabaseService.getWatchlist(req.user.id, req.accessToken);
    return res.json({ success: true, data: watchlist });
  } catch (err: unknown) {
    if (err instanceof SupabaseQueryError) {
      return res.status(err.statusCode).json({
        success: false,
        error: err.message,
        errorCode: err.errorCode,
      });
    }
    return res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load watchlist.',
      errorCode: 'WATCHLIST_QUERY_FAILED',
    });
  }
}

const VALID_WATCHLIST_STATUSES = new Set([
  'watching',
  'completed',
  'plan_to_watch',
  'dropped',
  'on_hold',
]);

function normalizeWatchlistStatus(
  raw: unknown
): 'watching' | 'completed' | 'plan_to_watch' | 'dropped' | 'on_hold' | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === 'plan') return 'plan_to_watch';
  if (VALID_WATCHLIST_STATUSES.has(trimmed)) {
    return trimmed as 'watching' | 'completed' | 'plan_to_watch' | 'dropped' | 'on_hold';
  }
  return null;
}

/**
 * Adds or updates an item in user watchlist.
 */
export async function updateWatchlist(req: AuthenticatedRequest, res: Response) {
  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const { animeId, animeTitle, posterUrl, format, status } = req.body ?? {};
  const parsedAnimeId = Number(animeId);
  const normalizedStatus = normalizeWatchlistStatus(status);
  if (!Number.isSafeInteger(parsedAnimeId) || parsedAnimeId <= 0 || !animeTitle || !normalizedStatus) {
    return res.status(400).json({ success: false, error: 'Valid animeId, animeTitle and status are required' });
  }

  const result = await supabaseService.upsertWatchlistItem(
    {
      userId: req.user.id,
      animeId: parsedAnimeId,
      animeTitle: String(animeTitle),
      posterUrl: posterUrl ? String(posterUrl) : undefined,
      format: format ? String(format) : undefined,
      status: normalizedStatus,
    },
    req.accessToken
  );

  if (!result.success) {
    return res.status(result.statusCode || 500).json({ success: false, error: result.error });
  }

  return res.json({ success: true, message: 'Watchlist updated' });
}

/**
 * Removes an anime entry from the authenticated user's watchlist.
 */
export async function removeFromWatchlist(req: AuthenticatedRequest, res: Response) {
  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const parsedAnimeId = Number(req.params.animeId);
  if (!Number.isSafeInteger(parsedAnimeId) || parsedAnimeId <= 0) {
    return res.status(400).json({ success: false, error: 'Valid positive animeId parameter is required' });
  }

  const result = await supabaseService.deleteWatchlistItem(req.user.id, parsedAnimeId, req.accessToken);
  if (!result.success) {
    return res.status(result.statusCode || 500).json({ success: false, error: result.error });
  }

  return res.json({ success: true, message: 'Removed from watchlist' });
}

/**
 * Bulk imports deduplicated watchlist entries for the authenticated user.
 */
export async function importWatchlist(req: AuthenticatedRequest, res: Response) {
  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  if (rawItems.length === 0) {
    return res.status(400).json({ success: false, error: 'items array is required' });
  }

  const validItems = [];
  for (const raw of rawItems.slice(0, 1000)) {
    const parsedAnimeId = Number(raw?.animeId);
    const normalizedStatus = normalizeWatchlistStatus(raw?.status);
    if (!Number.isSafeInteger(parsedAnimeId) || parsedAnimeId <= 0 || !raw?.animeTitle || !normalizedStatus) {
      continue;
    }
    validItems.push({
      userId: req.user.id,
      animeId: parsedAnimeId,
      animeTitle: String(raw.animeTitle),
      posterUrl: raw.posterUrl ? String(raw.posterUrl) : undefined,
      format: raw.format ? String(raw.format) : undefined,
      status: normalizedStatus,
    });
  }

  if (validItems.length === 0) {
    return res.status(400).json({ success: false, error: 'No valid watchlist entries provided' });
  }

  const result = await supabaseService.bulkUpsertWatchlistItems(req.user.id, validItems, req.accessToken);
  if (!result.success) {
    return res.status(result.statusCode || 500).json({ success: false, error: result.error });
  }

  return res.json({ success: true, data: { importedCount: result.importedCount } });
}

/**
 * Lists all anime IDs liked by the authenticated user.
 */
export async function getLikedAnimes(req: AuthenticatedRequest, res: Response) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Vary', 'Cookie, Authorization');

  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  try {
    const animeIds = await supabaseService.getUserLikedAnimeIds(req.user.id, req.accessToken);
    return res.json({ success: true, data: animeIds });
  } catch (err: unknown) {
    if (err instanceof SupabaseQueryError) {
      return res.status(err.statusCode).json({
        success: false,
        error: err.message,
        errorCode: err.errorCode,
      });
    }
    return res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load liked anime.',
      errorCode: 'LIKES_QUERY_FAILED',
    });
  }
}

/**
 * Lists the authenticated user's episode watch history.
 */
export async function getWatchHistory(req: AuthenticatedRequest, res: Response) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Vary', 'Cookie, Authorization');

  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  try {
    const history = await supabaseService.getWatchHistory(req.user.id, req.accessToken);
    return res.json({ success: true, data: history });
  } catch (err: unknown) {
    if (err instanceof SupabaseQueryError) {
      return res.status(err.statusCode).json({
        success: false,
        error: err.message,
        errorCode: err.errorCode,
      });
    }
    return res.status(500).json({
      success: false,
      error: err instanceof Error ? err.message : 'Failed to load watch history.',
      errorCode: 'HISTORY_QUERY_FAILED',
    });
  }
}

/**
 * Records episode watch progress for an authenticated user.
 */
export async function recordWatchHistory(req: AuthenticatedRequest, res: Response) {
  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const { animeId, animeTitle, episodeNumber, progressSeconds, durationSeconds } = req.body ?? {};
  const parsedAnimeId = Number(animeId);
  const parsedEp = Number(episodeNumber);
  if (!Number.isSafeInteger(parsedAnimeId) || parsedAnimeId <= 0 || !Number.isInteger(parsedEp) || parsedEp <= 0 || !animeTitle) {
    return res.status(400).json({ success: false, error: 'Valid animeId, animeTitle, and episodeNumber are required' });
  }

  const result = await supabaseService.upsertWatchHistoryItem(
    {
      userId: req.user.id,
      animeId: parsedAnimeId,
      animeTitle: String(animeTitle),
      episodeNumber: parsedEp,
      progressSeconds: Math.max(0, Number(progressSeconds) || 0),
      durationSeconds: Math.max(0, Number(durationSeconds) || 0),
    },
    req.accessToken
  );

  if (!result.success) {
    return res.status(result.statusCode || 500).json({ success: false, error: result.error });
  }

  return res.json({ success: true, message: 'Watch progress recorded' });
}

/**
 * Clears all watch history entries for the authenticated user.
 */
export async function clearWatchHistory(req: AuthenticatedRequest, res: Response) {
  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const result = await supabaseService.clearWatchHistory(req.user.id, req.accessToken);
  if (!result.success) {
    return res.status(result.statusCode || 500).json({ success: false, error: result.error });
  }

  return res.json({ success: true, message: 'Watch history cleared' });
}

/**
 * Retrieves the authenticated user's custom library folders.
 */
export async function getLibraryFolders(req: AuthenticatedRequest, res: Response) {
  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const result = await supabaseService.getLibraryFolders(req.user.id, req.accessToken);
  return res.json({
    success: true,
    data: result.folders,
    tableMissing: Boolean(result.tableMissing),
  });
}

/**
 * Creates or updates an authenticated user's custom folder and its item list.
 */
export async function upsertLibraryFolder(req: AuthenticatedRequest, res: Response) {
  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const folderId = String(req.params.folderId || req.body?.folderId || '').trim();
  const name = String(req.body?.name || '').trim();
  const itemIds = Array.isArray(req.body?.itemIds)
    ? req.body.itemIds.map((x: unknown) => String(x).trim()).filter(Boolean)
    : [];

  if (!folderId || folderId.length > 80 || !name || name.length > 80) {
    return res.status(400).json({ success: false, error: 'Valid folderId and folder name are required' });
  }

  const result = await supabaseService.upsertLibraryFolder(
    {
      folderId,
      userId: req.user.id,
      name,
      itemIds,
    },
    req.accessToken
  );

  if (!result.success) {
    return res.status(result.statusCode || 500).json({
      success: false,
      errorCode: result.errorCode,
      error: result.error,
    });
  }

  return res.json({ success: true, message: 'Folder saved' });
}

/**
 * Deletes an authenticated user's custom folder.
 */
export async function deleteLibraryFolder(req: AuthenticatedRequest, res: Response) {
  if (!req.user || !req.accessToken) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const folderId = String(req.params.folderId || '').trim();
  if (!folderId || folderId.length > 80) {
    return res.status(400).json({ success: false, error: 'Valid folderId parameter is required' });
  }

  const result = await supabaseService.deleteLibraryFolder(req.user.id, folderId, req.accessToken);
  if (!result.success) {
    return res.status(result.statusCode || 500).json({
      success: false,
      errorCode: result.errorCode,
      error: result.error,
    });
  }

  return res.json({ success: true, message: 'Folder deleted' });
}

function formatCooldownDuration(seconds: number): string {
  if (seconds >= 60) {
    const mins = Math.ceil(seconds / 60);
    return `${mins} minute${mins === 1 ? '' : 's'}`;
  }
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

function getGatewaySupabaseClient() {
  return supabaseService.createEphemeralAuthClient() || supabaseService.getClient();
}

function setHttpOnlySessionCookie(res: Response, accessToken: string, expiresInSec?: number | null) {
  if (typeof res.cookie !== 'function' || !accessToken) return;
  const isProd = config.nodeEnv === 'production';
  res.cookie('sevenanime_token', accessToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    maxAge: (expiresInSec && expiresInSec > 0 ? expiresInSec : 3600) * 1000,
    path: '/',
  });
}

function isSupabaseCaptchaError(err: { code?: string; message?: string } | null | undefined): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return code === 'captcha_failed' || msg.includes('captcha');
}

function applyRateLimitResponseHeaders(
  res: Response,
  result: { limit: number; remaining: number; resetAtMs: number; retryAfterSec?: number }
) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAtMs / 1000)));
}

async function enforceGatewayRateLimit(
  req: Request,
  res: Response,
  action: AuthRateLimitAction,
  normalizedEmail?: string
): Promise<boolean> {
  const ip = getTrustedClientIp(req);
  const result = await authRateLimiter.checkAuthAction(action, ip, normalizedEmail);
  applyRateLimitResponseHeaders(res, result);

  if (result.degradedUnavailable) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(503).json({
      success: false,
      errorCode: 'RATE_LIMITER_UNAVAILABLE',
      retryAfterSec: result.retryAfterSec,
      error: 'Authentication protection is temporarily unavailable. Please wait a moment and try again.',
    });
    return false;
  }

  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    const waitLabel = formatCooldownDuration(result.retryAfterSec);
    const messages: Record<AuthRateLimitAction, string> = {
      login: `Too many sign-in attempts. Please wait ${waitLabel} before trying again.`,
      signup: `Too many signup attempts. Please wait ${waitLabel} before trying again.`,
      recovery: `Too many password reset requests. Please wait ${waitLabel} before trying again.`,
      otp: `Too many verification attempts. Please wait ${waitLabel} before trying again.`,
    };
    res.status(429).json({
      success: false,
      errorCode: 'RATE_LIMITED',
      retryAfterSec: result.retryAfterSec,
      error: messages[action],
    });
    return false;
  }

  return true;
}

/**
 * Server-enforced Email + Password login gateway backed by Supabase GoTrue and Redis rate limiting.
 * Observes actual authentication outcome server-side; never stores or logs plaintext passwords.
 */
export async function emailPasswordLogin(req: Request, res: Response) {
  const rawEmail = req.body?.email;
  const rawPassword = req.body?.password;

  const cleanEmail = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  const password = typeof rawPassword === 'string' ? rawPassword : '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !password) {
    return res.status(400).json({ success: false, errorCode: 'invalid_input', error: 'Valid email and password are required.' });
  }

  const allowed = await enforceGatewayRateLimit(req, res, 'login', cleanEmail);
  if (!allowed) return;

  const sb = getGatewaySupabaseClient();
  if (!sb) {
    return res.status(503).json({ success: false, errorCode: 'auth_unavailable', error: 'Authentication service is unavailable.' });
  }

  const ip = getTrustedClientIp(req);
  try {
    const { data, error } = await sb.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (error) {
      if (isSupabaseCaptchaError(error)) {
        return res.status(503).json({
          success: false,
          errorCode: 'supabase_captcha_enabled',
          error: 'Password login failed because CAPTCHA is still enabled in Supabase Auth settings.',
        });
      }

      if (error.code === 'over_request_rate_limit' || error.status === 429) {
        return res.status(429).json({
          success: false,
          errorCode: 'over_request_rate_limit',
          error: error.message || 'Too many authentication requests. Please wait before trying again.',
        });
      }

      const errMsgLower = String(error.message || '').toLowerCase();
      if (error.code === 'email_not_confirmed' || errMsgLower.includes('email not confirmed')) {
        return res.status(403).json({
          success: false,
          errorCode: 'email_not_confirmed',
          error: error.message || 'Please verify your email address before signing in.',
        });
      }

      const failRes = await authRateLimiter.recordLoginOutcome('failure', ip, cleanEmail);
      applyRateLimitResponseHeaders(res, failRes);
      if (failRes.degradedUnavailable) {
        res.setHeader('Retry-After', String(failRes.retryAfterSec));
        return res.status(503).json({
          success: false,
          errorCode: 'RATE_LIMITER_UNAVAILABLE',
          retryAfterSec: failRes.retryAfterSec,
          error: 'Authentication protection is temporarily unavailable. Please wait a moment and try again.',
        });
      }
      if (!failRes.allowed) {
        res.setHeader('Retry-After', String(failRes.retryAfterSec));
        const waitLabel = formatCooldownDuration(failRes.retryAfterSec);
        return res.status(429).json({
          success: false,
          errorCode: 'RATE_LIMITED',
          retryAfterSec: failRes.retryAfterSec,
          error: `Too many failed sign-in attempts. Please wait ${waitLabel} before trying again.`,
        });
      }

      return res.status(401).json({
        success: false,
        errorCode: error.code || 'invalid_credentials',
        error: error.message || 'Invalid login credentials',
      });
    }

    if (!data?.session || !data?.user || !isUserEmailVerified(data.user)) {
      return res.status(403).json({
        success: false,
        errorCode: 'email_not_confirmed',
        error: 'Email verification is required before signing in.',
      });
    }

    await authRateLimiter.recordLoginOutcome('success', ip, cleanEmail).catch(() => {});
    await supabaseService.ensureProfileForVerifiedUser(data.user, data.session.access_token).catch((err) => {
      console.warn('[EmailLogin] Non-blocking profile ensure warning:', (err as Error)?.message || err);
    });

    setHttpOnlySessionCookie(res, data.session.access_token, data.session.expires_in);
    return res.json({
      success: true,
      session: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_at: data.session.expires_at,
        expires_in: data.session.expires_in,
        token_type: data.session.token_type,
        user: data.session.user,
      },
    });
  } catch {
    return res.status(500).json({ success: false, errorCode: 'auth_unavailable', error: 'Unable to verify credentials right now.' });
  }
}

/**
 * Server-enforced email signup gateway backed by Supabase Auth + distributed Redis rate limits.
 */
export async function emailSignup(req: Request, res: Response) {
  const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const cleanUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ success: false, errorCode: 'invalid_input', error: 'Please enter a valid email address.' });
  }
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanUsername)) {
    return res.status(400).json({
      success: false,
      errorCode: 'invalid_input',
      error: 'Username must be 3-24 characters using letters, numbers, or underscores.',
    });
  }
  if (password.length < 8) {
    return res.status(400).json({ success: false, errorCode: 'weak_password', error: 'Password must be at least 8 characters long.' });
  }

  const allowed = await enforceGatewayRateLimit(req, res, 'signup', cleanEmail);
  if (!allowed) return;

  const sb = getGatewaySupabaseClient();
  if (!sb) {
    return res.status(503).json({ success: false, errorCode: 'auth_unavailable', error: 'Authentication service is unavailable.' });
  }

  const avail = await supabaseService.checkUsernameAvailable(cleanUsername);
  if (!avail.available) {
    return res.status(409).json({
      success: false,
      errorCode: 'username_taken',
      error: 'That username is already taken. Please choose a different username.',
    });
  }

  try {
    const redirectOrigin = resolveClientRedirectOrigin(req);
    const { data, error } = await sb.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        emailRedirectTo: `${redirectOrigin}/`,
        data: { username: cleanUsername },
      },
    });

    if (error) {
      if (isSupabaseCaptchaError(error)) {
        return res.status(503).json({
          success: false,
          errorCode: 'supabase_captcha_enabled',
          error: 'Registration failed because CAPTCHA is still enabled in Supabase Auth settings.',
        });
      }
      const status = error.status === 429 || error.code === 'over_request_rate_limit' ? 429 : 400;
      return res.status(status).json({
        success: false,
        errorCode: error.code || 'signup_failed',
        error: error.message || 'Unable to register account.',
      });
    }

    if (data.session?.access_token && data.user && isUserEmailVerified(data.user)) {
      setHttpOnlySessionCookie(res, data.session.access_token, data.session.expires_in);
    }

    return res.json({
      success: true,
      session: data.session
        ? {
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
            expires_at: data.session.expires_at,
            expires_in: data.session.expires_in,
            token_type: data.session.token_type,
            user: data.session.user,
          }
        : null,
      user: data.user ?? null,
    });
  } catch {
    return res.status(500).json({ success: false, errorCode: 'auth_unavailable', error: 'Unable to create account right now.' });
  }
}

/**
 * Server-enforced signup OTP verification gateway.
 */
export async function emailVerifyOtp(req: Request, res: Response) {
  const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const cleanToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !/^\d{6}$/.test(cleanToken)) {
    return res.status(400).json({ success: false, errorCode: 'invalid_otp', error: 'Valid email and 6-digit code are required.' });
  }

  const allowed = await enforceGatewayRateLimit(req, res, 'otp', cleanEmail);
  if (!allowed) return;

  const sb = getGatewaySupabaseClient();
  if (!sb) {
    return res.status(503).json({ success: false, errorCode: 'auth_unavailable', error: 'Authentication service is unavailable.' });
  }

  const ip = getTrustedClientIp(req);
  try {
    const { data, error } = await sb.auth.verifyOtp({
      email: cleanEmail,
      token: cleanToken,
      type: 'signup',
    });

    if (error || !data?.session || !data?.user) {
      const status = error?.status === 429 || error?.code === 'over_request_rate_limit' ? 429 : 400;
      return res.status(status).json({
        success: false,
        errorCode: error?.code || 'invalid_otp',
        error: error?.message || 'Verification code is invalid or expired.',
      });
    }

    await authRateLimiter.recordLoginOutcome('success', ip, cleanEmail).catch(() => {});
    await supabaseService.ensureProfileForVerifiedUser(data.user, data.session.access_token).catch(() => {});
    setHttpOnlySessionCookie(res, data.session.access_token, data.session.expires_in);

    return res.json({
      success: true,
      session: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_at: data.session.expires_at,
        expires_in: data.session.expires_in,
        token_type: data.session.token_type,
        user: data.session.user,
      },
    });
  } catch {
    return res.status(500).json({ success: false, errorCode: 'verification_failed', error: 'Unable to verify code right now.' });
  }
}

/**
 * Server-enforced OTP resend gateway (protected by Redis rate limits).
 */
export async function emailResendOtp(req: Request, res: Response) {
  const cleanEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ success: false, errorCode: 'invalid_email', error: 'Valid email address is required.' });
  }

  const allowed = await enforceGatewayRateLimit(req, res, 'otp', cleanEmail);
  if (!allowed) return;

  const sb = getGatewaySupabaseClient();
  if (!sb) {
    return res.status(503).json({ success: false, errorCode: 'auth_unavailable', error: 'Authentication service is unavailable.' });
  }

  try {
    const redirectOrigin = resolveClientRedirectOrigin(req);
    const { error } = await sb.auth.resend({
      type: 'signup',
      email: cleanEmail,
      options: {
        emailRedirectTo: `${redirectOrigin}/`,
      },
    });

    if (error) {
      if (isSupabaseCaptchaError(error)) {
        return res.status(503).json({
          success: false,
          errorCode: 'supabase_captcha_enabled',
          error: 'Resend failed because CAPTCHA is still enabled in Supabase Auth settings.',
        });
      }
      const status = error.status === 429 || error.code === 'over_request_rate_limit' ? 429 : 400;
      return res.status(status).json({
        success: false,
        errorCode: error.code || 'resend_failed',
        error: error.message || 'Unable to resend verification email.',
      });
    }

    return res.json({ success: true });
  } catch {
    return res.status(500).json({ success: false, errorCode: 'resend_failed', error: 'Unable to resend verification email.' });
  }
}

/**
 * Initiates a password reset via Supabase Auth without exposing email existence
 * or trusting caller-supplied reset links/codes. Enforces distributed Redis rate limits.
 */
export async function sendPasswordReset(req: Request, res: Response) {
  const rawEmail = req.body?.email;
  const cleanEmail = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ success: false, error: 'Valid email address is required' });
  }

  const allowed = await enforceGatewayRateLimit(req, res, 'recovery', cleanEmail);
  if (!allowed) return;

  const sb = getGatewaySupabaseClient();
  if (!supabaseService.isReady() || !sb) {
    return res.status(503).json({ success: false, error: 'Authentication service is unavailable.' });
  }

  try {
    const redirectOrigin = resolveClientRedirectOrigin(req);
    const { error } = await sb.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: `${redirectOrigin}/reset-password`,
    });

    if (error && isSupabaseCaptchaError(error)) {
      return res.status(503).json({
        success: false,
        errorCode: 'supabase_captcha_enabled',
        error: 'Password reset failed because CAPTCHA is still enabled in Supabase Auth settings.',
      });
    }

    if (error && (error.code === 'over_request_rate_limit' || error.status === 429)) {
      return res.status(429).json({
        success: false,
        errorCode: 'over_request_rate_limit',
        error: error.message || 'Too many password reset requests. Please wait before trying again.',
      });
    }
  } catch {
    // Do not leak internal errors or account existence on public password reset requests
  }

  return res.json({
    success: true,
    message: 'If an account is associated with that email address, password reset instructions have been sent.',
  });
}

/**
 * Lists the authenticated user's subscribed episode release alerts.
 */
export async function getUserAlerts(req: AuthenticatedRequest, res: Response) {
  if (!req.user) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const alerts = await episodeSyncStore.getUserAlerts(req.user.id);
  return res.json({ success: true, data: alerts });
}

/**
 * Enables or disables episode release notifications for an anime.
 */
export async function setUserAlert(req: AuthenticatedRequest, res: Response) {
  if (!req.user) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  const { anilistId, animeTitle, routeId, posterUrl, enabled } = req.body ?? {};
  const idNum = Number(anilistId);
  if (!Number.isInteger(idNum) || idNum <= 0 || !animeTitle || !routeId) {
    return res.status(400).json({
      success: false,
      error: 'anilistId, animeTitle, and routeId are required',
    });
  }

  const record = await episodeSyncStore.setUserAlert({
    userId: req.user.id,
    anilistId: idNum,
    animeTitle: String(animeTitle),
    routeId: String(routeId),
    posterUrl: posterUrl ? String(posterUrl) : undefined,
    enabled: Boolean(enabled),
  });
  return res.json({ success: true, data: record });
}
