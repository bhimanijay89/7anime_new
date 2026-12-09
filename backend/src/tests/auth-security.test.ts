import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Request, Response } from 'express';
import { extractCookie, isUserEmailVerified, optionalAuth, requireAuth } from '../middleware/auth.middleware.js';
import { config, parseCorsOrigins } from '../config/env.js';
import {
  authStore,
  checkUsernameAvailability,
  decodeOriginFromOAuthState,
  emailPasswordLogin,
  emailSignup,
  emailVerifyOtp,
  emailResendOtp,
  exchangeAuthTicket,
  getGoogleOAuthUrl,
  getMe,
  getSessionState,
  getWatchlist,
  handleGoogleOAuthCallback,
  initiateGoogleOAuth,
  logout,
  resolveClientRedirectOrigin,
  sendPasswordReset,
  updateProfile,
  updateWatchlist,
} from '../controllers/auth.controller.js';
import {
  DistributedAuthRateLimiter,
  hashIdentifierForRateLimit,
  type RedisCommandClient,
} from '../services/auth/rate-limiter.service.js';
import { getJwtExpirationMs, supabaseService } from '../services/supabase/supabase.service.js';

function createFakeJwt(expUnixSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'user-1', exp: expUnixSeconds })).toString('base64url');
  return `${header}.${payload}.fakesig`;
}

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const clearedCookies: string[] = [];
  const setCookies: string[] = [];
  const headers: Record<string, string> = {};

  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(data: any) {
      body = data;
      return this;
    },
    cookie(name: string) {
      setCookies.push(name);
      return this;
    },
    clearCookie(name: string) {
      clearedCookies.push(name);
      return this;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      headers[String(name).toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
      return this;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getClearedCookies: () => clearedCookies,
    getSetCookies: () => setCookies,
    getHeaders: () => headers,
  };
}

test('1. getJwtExpirationMs parses valid JWT exp claims and ignores non-JWTs safely', () => {
  const exp = Math.floor(Date.now() / 1000) + 120;
  const jwt = createFakeJwt(exp);
  assert.equal(getJwtExpirationMs(jwt), exp * 1000);
  assert.equal(getJwtExpirationMs('not.a.jwt.with.four.parts'), null);
  assert.equal(getJwtExpirationMs('opaque-token'), null);
});

test('2. requireAuth rejects missing, invalid, expired, and unverified email accounts; optionalAuth drops unverified users', async () => {
  // Missing token
  {
    const req = { headers: {} } as Request;
    const mock = createMockRes();
    let nextCalled = false;
    await requireAuth(req as any, mock.res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(mock.getStatus(), 401);
  }

  // Expired JWT is rejected immediately
  {
    const expiredJwt = createFakeJwt(Math.floor(Date.now() / 1000) - 60);
    const req = { headers: { authorization: `Bearer ${expiredJwt}` } } as Request;
    const mock = createMockRes();
    let nextCalled = false;
    await requireAuth(req as any, mock.res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(mock.getStatus(), 401);
  }

  const origVerify = supabaseService.verifyUserToken.bind(supabaseService);
  try {
    // Invalid / unverified signature token
    supabaseService.verifyUserToken = async () => null;
    {
      const req = { headers: { authorization: 'Bearer bogus.token.value' } } as Request;
      const mock = createMockRes();
      let nextCalled = false;
      await requireAuth(req as any, mock.res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, false);
      assert.equal(mock.getStatus(), 401);
    }

    // Valid JWT belonging to an UNVERIFIED email account must be rejected (403 EmailNotVerified)
    supabaseService.verifyUserToken = async () =>
      ({
        id: 'unverified-uuid',
        email: 'pending@7anime.example',
        email_confirmed_at: null,
        app_metadata: { provider: 'email' },
        user_metadata: { email_verified: false },
      }) as any;
    {
      const req = { headers: { authorization: 'Bearer unverified.user.jwt' } } as Request;
      const mock = createMockRes();
      let nextCalled = false;
      await requireAuth(req as any, mock.res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, false);
      assert.equal(mock.getStatus(), 403);
      assert.equal(mock.getBody()?.error, 'EmailNotVerified');
    }

    // optionalAuth must treat unverified user tokens as guest (req.user remains undefined)
    {
      const req = { headers: { authorization: 'Bearer unverified.user.jwt' } } as any;
      const mock = createMockRes();
      let nextCalled = false;
      await optionalAuth(req, mock.res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
      assert.equal(req.user, undefined);
    }

    // Valid Google OAuth user with email_verified=true (or email_confirmed_at) passes requireAuth
    supabaseService.verifyUserToken = async () =>
      ({
        id: 'google-uuid',
        email: 'google@gmail.com',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        app_metadata: { provider: 'google' },
        user_metadata: { email_verified: true },
      }) as any;
    {
      const req = { headers: { authorization: 'Bearer google.user.jwt' } } as any;
      const mock = createMockRes();
      let nextCalled = false;
      await requireAuth(req, mock.res, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, true);
      assert.equal(req.user?.id, 'google-uuid');
    }
  } finally {
    supabaseService.verifyUserToken = origVerify;
  }
});

test('3. isUserEmailVerified correctly validates confirmed email and trusted OAuth claims', () => {
  assert.equal(
    isUserEmailVerified({
      id: '1',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      app_metadata: { provider: 'email' },
    } as any),
    true
  );
  assert.equal(
    isUserEmailVerified({
      id: '2',
      email_confirmed_at: null,
      app_metadata: { provider: 'email' },
      user_metadata: { email_verified: true },
    } as any),
    false
  );
  assert.equal(
    isUserEmailVerified({
      id: '3',
      email_confirmed_at: null,
      app_metadata: { provider: 'google' },
      user_metadata: { email_verified: true },
    } as any),
    true
  );
  assert.equal(
    isUserEmailVerified({
      id: '4',
      email_confirmed_at: null,
      app_metadata: { provider: 'google' },
      user_metadata: { email_verified: false },
    } as any),
    false
  );
});

test('4. logout clears cookies and invalidates cached bearer token in verification cache', async () => {
  const validExp = Math.floor(Date.now() / 1000) + 3600;
  const jwt = createFakeJwt(validExp);
  const origClient = (supabaseService as any).client;
  let getUserCalls = 0;
  let revokeOnServer = false;

  (supabaseService as any).client = {
    auth: {
      async getUser(token: string) {
        getUserCalls += 1;
        if (revokeOnServer || token !== jwt) {
          return { data: { user: null }, error: { message: 'Session revoked' } };
        }
        return {
          data: {
            user: {
              id: '44444444-4444-4444-8444-444444444444',
              email: 'member@7anime.example',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              app_metadata: { provider: 'email' },
              user_metadata: { username: 'Member' },
              created_at: '2026-01-01T00:00:00Z',
            },
          },
          error: null,
        };
      },
      async signOut() {
        return { error: null };
      },
    },
  };

  try {
    const u1 = await supabaseService.verifyUserToken(jwt);
    assert.ok(u1);
    assert.equal(getUserCalls, 1);

    const u2 = await supabaseService.verifyUserToken(jwt);
    assert.ok(u2);
    assert.equal(getUserCalls, 1);

    revokeOnServer = true;
    const logoutReq = { headers: { authorization: `Bearer ${jwt}` } } as Request;
    const logoutMock = createMockRes();
    await logout(logoutReq, logoutMock.res);
    assert.equal(logoutMock.getBody()?.success, true);
    assert.deepEqual(logoutMock.getClearedCookies().sort(), [
      'oauth_state',
      'sb-access-token',
      'sevenanime_token',
    ]);

    const u3 = await supabaseService.verifyUserToken(jwt);
    assert.equal(u3, null);
    assert.equal(getUserCalls, 2);
  } finally {
    supabaseService.invalidateUserToken(jwt);
    (supabaseService as any).client = origClient;
  }
});

test('5. Valid Google OAuth single-use auth_ticket exchange & getMe preserve Google login flow', async () => {
  const ticket = crypto.randomBytes(16).toString('hex');
  await authStore.saveAuthTicket(
    ticket,
    {
      ticket,
      session: {
        access_token: 'google_access_jwt',
        refresh_token: 'google_refresh_tok',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        token_type: 'bearer',
        user: {
          id: '55555555-5555-4555-8555-555555555555',
          email: 'googlefan@gmail.com',
          user_metadata: { full_name: 'GoogleFan' },
        },
      },
      createdAt: Date.now(),
    },
    60
  );

  const req1 = { body: { ticket } } as Request;
  const mock1 = createMockRes();
  await exchangeAuthTicket(req1, mock1.res);
  assert.equal(mock1.getStatus(), 200);
  assert.equal(mock1.getBody()?.success, true);
  assert.equal(mock1.getBody()?.session?.access_token, 'google_access_jwt');
  assert.ok(mock1.getSetCookies().includes('sevenanime_token'));

  const req2 = { body: { ticket } } as Request;
  const mock2 = createMockRes();
  await exchangeAuthTicket(req2, mock2.res);
  assert.equal(mock2.getStatus(), 401);

  const origGetProfile = supabaseService.getUserProfile.bind(supabaseService);
  supabaseService.getUserProfile = async (u) => ({
    id: u.id,
    email: u.email || '',
    username: 'GoogleFan',
  });
  try {
    const meReq = {
      query: { userId: 'attacker-id' },
      user: {
        id: '55555555-5555-4555-8555-555555555555',
        email: 'googlefan@gmail.com',
        created_at: '2026-01-01T00:00:00Z',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        app_metadata: { provider: 'google' },
        user_metadata: { full_name: 'GoogleFan' },
      },
    } as any;
    const meMock = createMockRes();
    await getMe(meReq, meMock.res);
    assert.equal(meMock.getStatus(), 200);
    assert.equal(meMock.getBody()?.data?.user?.id, '55555555-5555-4555-8555-555555555555');
    assert.equal(meMock.getBody()?.data?.user?.email_confirmed_at, '2026-01-01T00:00:00Z');
  } finally {
    supabaseService.getUserProfile = origGetProfile;
  }
});

test('6. checkUsernameAvailability validates format, escapes SQL wildcards, and detects taken usernames', async () => {
  const badReq = { query: { username: 'a!' } } as unknown as Request;
  const badMock = createMockRes();
  await checkUsernameAvailability(badReq, badMock.res);
  assert.equal(badMock.getStatus(), 400);

  const origAdmin = (supabaseService as any).adminClient;
  let capturedPattern = '';
  const storedNames = ['ZoroFan99', 'Kuro_User'];
  (supabaseService as any).adminClient = {
    from() {
      return {
        select() {
          return {
            ilike(_col: string, pattern: string) {
              capturedPattern = pattern;
              return {
                async limit() {
                  const unescaped = pattern.replace(/\\([%_\\])/g, '$1').toLowerCase();
                  const hit = storedNames.some((n) => n.toLowerCase() === unescaped);
                  return { data: hit ? [{ id: 'some-id' }] : [], error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  try {
    const takenReq = { query: { username: 'zorofan99' } } as unknown as Request;
    const takenMock = createMockRes();
    await checkUsernameAvailability(takenReq, takenMock.res);
    assert.equal(takenMock.getStatus(), 200);
    assert.equal(takenMock.getBody()?.available, false);

    const availReq = { query: { username: 'Kuro_Fresh' } } as unknown as Request;
    const availMock = createMockRes();
    await checkUsernameAvailability(availReq, availMock.res);
    assert.equal(availMock.getStatus(), 200);
    assert.equal(availMock.getBody()?.available, true);
    assert.equal(capturedPattern, 'Kuro\\_Fresh');
  } finally {
    (supabaseService as any).adminClient = origAdmin;
  }
});

test('7. sendPasswordReset validates email, blocks caller resetCodeOrUrl injection, and stays non-enumerating', async () => {
  const invalidReq = { body: { email: 'invalid-email' } } as Request;
  const invalidMock = createMockRes();
  await sendPasswordReset(invalidReq, invalidMock.res);
  assert.equal(invalidMock.getStatus(), 400);

  const origClient = (supabaseService as any).client;
  const origCreateEphemeral = supabaseService.createEphemeralAuthClient.bind(supabaseService);
  const origIsReady = supabaseService.isReady.bind(supabaseService);
  let capturedEmail: string | null = null;
  let capturedRedirect: string | undefined;

  const mockAuthClient = {
    auth: {
      async resetPasswordForEmail(email: string, opts?: { redirectTo?: string }) {
        capturedEmail = email;
        capturedRedirect = opts?.redirectTo;
        return { data: {}, error: null };
      },
    },
  };

  supabaseService.isReady = () => true;
  (supabaseService as any).client = mockAuthClient;
  supabaseService.createEphemeralAuthClient = () => mockAuthClient as any;

  try {
    const req = {
      ip: `198.51.100.${(Date.now() % 180) + 10}`,
      body: {
        email: `someone-${Date.now()}@7anime.example`,
        resetCodeOrUrl: 'https://evil-phishing.example/steal',
      },
    } as Request;
    const mock = createMockRes();
    await sendPasswordReset(req, mock.res);
    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getBody()?.success, true);
    assert.equal(capturedEmail, req.body.email);
    assert.notEqual(capturedRedirect, 'https://evil-phishing.example/steal');
    assert.match(String(capturedRedirect || ''), /\/reset-password$/);
    assert.doesNotMatch(mock.getBody()?.message || '', /7anime\.example/);
  } finally {
    supabaseService.isReady = origIsReady;
    (supabaseService as any).client = origClient;
    supabaseService.createEphemeralAuthClient = origCreateEphemeral;
  }
});

test('8. ensureProfileForVerifiedUser preserves existing customized profile without overwriting or duplicating', async () => {
  const origAdmin = (supabaseService as any).adminClient;
  let updateCalled = false;
  let upsertCalled = false;

  const existingRow = {
    id: '55555555-5555-4555-8555-555555555555',
    username: 'CustomOtakuName',
    display_name: 'Custom Otaku',
    avatar_url: 'https://cdn.example.com/custom.png',
  };

  (supabaseService as any).adminClient = {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return { data: existingRow, error: null };
                },
              };
            },
          };
        },
        update() {
          updateCalled = true;
          return { eq: async () => ({ error: null }) };
        },
        async upsert() {
          upsertCalled = true;
          return { error: null };
        },
      };
    },
  };

  try {
    const res = await supabaseService.ensureProfileForVerifiedUser({
      id: existingRow.id,
      email: 'googlefan@gmail.com',
      user_metadata: { full_name: 'Google Default Name', avatar_url: 'https://lh3.googleusercontent.com/default.png' },
    } as any);

    assert.equal(res.success, true);
    assert.equal(updateCalled, false);
    assert.equal(upsertCalled, false);
  } finally {
    (supabaseService as any).adminClient = origAdmin;
  }
});

test('9. Static SQL verification: auth-email-otp-profiles-migration.sql index compatibility, search_path, and GET STACKED DIAGNOSTICS', async () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const sqlPath = path.resolve(__dirname, '../db/auth-email-otp-profiles-migration.sql');
  const sql = await fs.readFile(sqlPath, 'utf8');

  // SECURITY DEFINER + locked empty search_path + idempotency + trigger preservation
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.handle_new_user\(\)/);
  assert.match(sql, /SECURITY DEFINER[\s\S]*?SET search_path = ''/);
  assert.match(sql, /ON CONFLICT \(id\) DO NOTHING/);
  assert.match(sql, /DROP TRIGGER IF EXISTS on_auth_user_created ON auth\.users;/);
  assert.match(sql, /CREATE TRIGGER on_auth_user_created\s+AFTER INSERT ON auth\.users/);

  // Pre-check & existing index compatibility guard (including PostgreSQL NullTest parenthesization variants)
  assert.match(sql, /pg_catalog\.pg_get_expr\(i\.indexprs,\s*i\.indrelid\)/);
  assert.match(sql, /pg_catalog\.pg_get_expr\(i\.indpred,\s*i\.indrelid\)/);
  assert.match(sql, /COALESCE\(v_indnatts,\s*0\)\s*<>\s*1/);
  assert.match(sql, /'lower\(btrim\(username\)\)'/);
  assert.match(sql, /'\(nullif\(btrim\(username\),''''\)\)isnotnull'/);
  assert.match(sql, /GROUP BY pg_catalog\.lower\(pg_catalog\.btrim\(username\)\)/);

  // Transactional atomicity (BEGIN ... COMMIT) + specific constraint retry via GET STACKED DIAGNOSTICS
  assert.match(sql, /^[\s\S]*?\bBEGIN;/);
  assert.match(sql, /\bCOMMIT;\s*$/);
  assert.match(sql, /GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;/);
  assert.match(sql, /IF v_constraint_name IS DISTINCT FROM 'uq_profiles_username_lower' THEN\s+RAISE;/);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS profiles_username_key;/);
});

test('10. Trigger state-machine simulation (mocked): OAuth concurrent retry, unrelated unique_violation re-raise, and explicit collision', () => {
  // Behavioral model of handle_new_user() (note: NOT a live PostgreSQL instance)
  const rows = new Map<string, { id: string; email: string; username: string }>();

  class PgUniqueViolation extends Error {
    public readonly code = '23505';
    public readonly constraint: string;
    constructor(constraint: string) {
      super(`duplicate key value violates unique constraint "${constraint}"`);
      this.constraint = constraint;
    }
  }

  function simulateHandleNewUser(opts: {
    id: string;
    email: string;
    requestedUsername?: string | null;
    forceRaceConstraintOnAttempt?: Record<number, string>;
  }) {
    if (rows.has(opts.id)) return rows.get(opts.id)!;

    const reqName = opts.requestedUsername?.trim() || null;
    const prefix = opts.email.split('@')[0] || 'user';

    const insertRow = (candidate: string, attempt: number) => {
      if (opts.forceRaceConstraintOnAttempt?.[attempt]) {
        throw new PgUniqueViolation(opts.forceRaceConstraintOnAttempt[attempt]);
      }
      for (const existing of rows.values()) {
        if (existing.username.trim().toLowerCase() === candidate.trim().toLowerCase()) {
          throw new PgUniqueViolation('uq_profiles_username_lower');
        }
      }
      const created = { id: opts.id, email: opts.email, username: candidate };
      rows.set(opts.id, created);
      return created;
    };

    if (reqName) {
      return insertRow(reqName, 0);
    }

    const base = prefix.trim() || 'user';
    const baseTaken = Array.from(rows.values()).some(
      (r) => r.username.trim().toLowerCase() === base.trim().toLowerCase()
    );
    let attempt = baseTaken ? 1 : 0;
    const maxAttempts = 5;

    while (true) {
      const candidate =
        attempt === 0
          ? base
          : `${base.slice(0, 23)}_${
              attempt === 1
                ? opts.id.replace(/-/g, '').slice(0, 6)
                : crypto.createHash('md5').update(`${opts.id}:${attempt}`).digest('hex').slice(0, 6)
            }`;
      assert.ok(candidate.length <= 30 || attempt === 0);

      try {
        return insertRow(candidate, attempt);
      } catch (err) {
        if (!(err instanceof PgUniqueViolation)) throw err;
        if (rows.has(opts.id)) return rows.get(opts.id)!;
        if (err.constraint !== 'uq_profiles_username_lower') throw err;
        if (attempt >= maxAttempts) throw err;
        attempt += 1;
      }
    }
  }

  // Seed existing user
  const u1 = simulateHandleNewUser({
    id: 'aaaa1111-0000-4000-8000-000000000001',
    email: 'john@gmail.com',
  });
  assert.equal(u1.username, 'john');

  // Concurrent OAuth collision on base username (0 -> uq_profiles_username_lower -> 1) and attempt 1 collision (1 -> 2)
  const u2 = simulateHandleNewUser({
    id: 'bbbb2222-0000-4000-8000-000000000002',
    email: 'john@outlook.com',
    forceRaceConstraintOnAttempt: {
      0: 'uq_profiles_username_lower',
      1: 'uq_profiles_username_lower',
    },
  });
  assert.match(u2.username, /^john_[0-9a-f]{6}$/);
  assert.notEqual(u2.username, 'john_bbbb22'); // transitioned past attempt 1 to attempt 2

  // Unrelated unique_violation must re-raise immediately without retrying
  assert.throws(
    () =>
      simulateHandleNewUser({
        id: 'cccc3333-0000-4000-8000-000000000003',
        email: 'alex@gmail.com',
        forceRaceConstraintOnAttempt: { 0: 'profiles_email_key' },
      }),
    (err: unknown) => err instanceof PgUniqueViolation && err.constraint === 'profiles_email_key'
  );

  // Explicit user-selected username collision must fail with uq_profiles_username_lower without renaming
  assert.throws(
    () =>
      simulateHandleNewUser({
        id: 'dddd4444-0000-4000-8000-000000000004',
        email: 'custom@7anime.example',
        requestedUsername: 'JOHN',
      }),
    (err: unknown) => err instanceof PgUniqueViolation && err.constraint === 'uq_profiles_username_lower'
  );
});

test('extractCookie preserves equals signs and safely handles malformed percent-encoding', () => {
  const req = {
    headers: {
      cookie: 'other=1; sevenanime_token=abc.def==; bad_cookie=%E0%A4%A',
    },
  } as unknown as Request;

  assert.equal(extractCookie(req, 'sevenanime_token'), 'abc.def==');
  assert.equal(extractCookie(req, 'bad_cookie'), '%E0%A4%A');
  assert.equal(extractCookie(req, 'missing'), null);
});

test('updateProfile returns 409 on duplicate username violation', async () => {
  const origUpsert = supabaseService.upsertUserProfile;
  supabaseService.upsertUserProfile = (async () => ({
    success: false,
    error: 'Username is already taken.',
  })) as typeof supabaseService.upsertUserProfile;

  try {
    const req = {
      user: { id: 'user-1', email: 'u1@example.com' },
      accessToken: 'user-jwt',
      body: { username: 'ExistingUser' },
    } as unknown as Request;
    const mockRes = createMockRes();
    await updateProfile(req as any, mockRes.res);
    assert.equal(mockRes.getStatus(), 409);
    assert.equal(mockRes.getBody().success, false);
    assert.equal(mockRes.getBody().error, 'Username is already taken.');
  } finally {
    supabaseService.upsertUserProfile = origUpsert;
  }
});

test('watchlist endpoints validate inputs and forward user accessToken for RLS', async () => {
  const origGet = supabaseService.getWatchlist;
  const origUpsert = supabaseService.upsertWatchlistItem;
  let capturedGetToken: string | undefined;
  let capturedUpsertToken: string | undefined;

  supabaseService.getWatchlist = (async (_userId: string, accessToken?: string) => {
    capturedGetToken = accessToken;
    return [];
  }) as typeof supabaseService.getWatchlist;

  supabaseService.upsertWatchlistItem = (async (_item: any, accessToken?: string) => {
    capturedUpsertToken = accessToken;
    return { success: true };
  }) as typeof supabaseService.upsertWatchlistItem;

  try {
    const getReq = {
      user: { id: 'user-rls-1' },
      accessToken: 'jwt-token-get',
    } as unknown as Request;
    const getRes = createMockRes();
    await getWatchlist(getReq as any, getRes.res);
    assert.equal(getRes.getStatus(), 200);
    assert.equal(capturedGetToken, 'jwt-token-get');

    const invalidStatusReq = {
      user: { id: 'user-rls-1' },
      accessToken: 'jwt-token-put',
      body: { animeId: 151807, animeTitle: 'Solo Leveling', status: 'invalid_state' },
    } as unknown as Request;
    const badRes = createMockRes();
    await updateWatchlist(invalidStatusReq as any, badRes.res);
    assert.equal(badRes.getStatus(), 400);

    const validReq = {
      user: { id: 'user-rls-1' },
      accessToken: 'jwt-token-put',
      body: { animeId: 151807, animeTitle: 'Solo Leveling', status: 'watching' },
    } as unknown as Request;
    const okRes = createMockRes();
    await updateWatchlist(validReq as any, okRes.res);
    assert.equal(okRes.getStatus(), 200);
    assert.equal(capturedUpsertToken, 'jwt-token-put');
  } finally {
    supabaseService.getWatchlist = origGet;
    supabaseService.upsertWatchlistItem = origUpsert;
  }
});

test('getSessionState returns HTTP 200 authenticated=false for guests with no-store/Vary headers while protected auth routes require auth', async () => {
  const guestReq = {} as unknown as Request;
  const sessionMock = createMockRes();
  await getSessionState(guestReq as any, sessionMock.res);
  assert.equal(sessionMock.getStatus(), 200);
  assert.equal(sessionMock.getBody().success, true);
  assert.equal(sessionMock.getBody().authenticated, false);
  assert.equal(sessionMock.getBody().data, null);
  assert.match(sessionMock.getHeaders()['cache-control'] || '', /no-store/);
  assert.equal(sessionMock.getHeaders()['vary'], 'Cookie, Authorization');

  const meMock = createMockRes();
  await getMe(guestReq as any, meMock.res);
  assert.equal(meMock.getStatus(), 401);

  const authRouteSrc = await fs.readFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../routes/auth.route.ts'), 'utf8');
  assert.match(authRouteSrc, /authRouter\.get\('\/session',\s*optionalAuth,\s*getSessionState\)/);
  assert.match(authRouteSrc, /authRouter\.get\('\/me',\s*requireAuth,\s*getMe\)/);
  assert.match(authRouteSrc, /authRouter\.post\('\/profile',\s*requireAuth,\s*updateProfile\)/);
  assert.match(authRouteSrc, /authRouter\.get\('\/watchlist',\s*requireAuth,\s*getWatchlist\)/);
  assert.match(authRouteSrc, /authRouter\.post\('\/watchlist',\s*requireAuth,\s*updateWatchlist\)/);
  assert.match(authRouteSrc, /authRouter\.get\('\/alerts',\s*requireAuth,\s*getUserAlerts\)/);
  assert.match(authRouteSrc, /authRouter\.post\('\/alerts',\s*requireAuth,\s*setUserAlert\)/);

  const origVerify = supabaseService.verifyUserToken.bind(supabaseService);
  const origProfile = supabaseService.getUserProfile;
  supabaseService.verifyUserToken = (async (token: string) => {
    if (token === 'cookie-verified-jwt') {
      return {
        id: 'u-cookie-1',
        email: 'cookie@7anime.example',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        app_metadata: { provider: 'google' },
      } as any;
    }
    return null;
  }) as typeof supabaseService.verifyUserToken;
  supabaseService.getUserProfile = (async (user: any) => ({
    id: user.id,
    email: user.email,
    username: 'VerifiedUser',
    displayName: 'Verified User',
  })) as typeof supabaseService.getUserProfile;

  try {
    // Valid cookie token passes optionalAuth and returns authenticated session
    const cookieReq = { headers: { cookie: 'sevenanime_token=cookie-verified-jwt' } } as any;
    await optionalAuth(cookieReq, sessionMock.res, () => {});
    const cookieResMock = createMockRes();
    await getSessionState(cookieReq, cookieResMock.res);
    assert.equal(cookieResMock.getStatus(), 200);
    assert.equal(cookieResMock.getBody().authenticated, true);
    assert.equal(cookieResMock.getBody().data.profile.username, 'VerifiedUser');

    // Invalid cookie token drops user in optionalAuth and returns authenticated=false without error
    const badCookieReq = { headers: { cookie: 'sevenanime_token=expired-or-bogus-jwt' } } as any;
    await optionalAuth(badCookieReq, sessionMock.res, () => {});
    const badResMock = createMockRes();
    await getSessionState(badCookieReq, badResMock.res);
    assert.equal(badResMock.getStatus(), 200);
    assert.equal(badResMock.getBody().authenticated, false);
    assert.equal(badResMock.getBody().data, null);
  } finally {
    supabaseService.verifyUserToken = origVerify;
    supabaseService.getUserProfile = origProfile;
  }
});

test('DistributedAuthRateLimiter enforces atomic Redis limits, failed-login cooldown, multi-IP isolation, expiration, concurrency, and fail-safe outage mode', async () => {
  let fakeNow = 1_000_000;
  const redisData = new Map<string, { count: number; expiresAt: number }>();

  const mockRedis: RedisCommandClient = {
    async evalAtomicCounter(key, windowMs) {
      const cur = redisData.get(key);
      if (!cur || fakeNow >= cur.expiresAt) {
        const next = { count: 1, expiresAt: fakeNow + windowMs };
        redisData.set(key, next);
        return { count: 1, ttlMs: windowMs };
      }
      cur.count += 1;
      return { count: cur.count, ttlMs: Math.max(1000, cur.expiresAt - fakeNow) };
    },
    async peekCounter(key) {
      const cur = redisData.get(key);
      if (!cur || fakeNow >= cur.expiresAt) {
        redisData.delete(key);
        return { count: 0, ttlMs: -1 };
      }
      return { count: cur.count, ttlMs: Math.max(1000, cur.expiresAt - fakeNow) };
    },
    async deleteKey(key) {
      redisData.delete(key);
    },
  };

  const limiter = new DistributedAuthRateLimiter({
    redisClient: mockRedis,
    isProduction: () => true,
    policy: {
      loginWindowMs: 60_000,
      loginIpMax: 10,
      loginFailWindowMs: 60_000,
      loginFailAccountMax: 3,
      loginFailIpMax: 10,
      signupWindowMs: 60_000,
      signupIpMax: 3,
      signupAccountMax: 2,
      recoveryWindowMs: 60_000,
      recoveryIpMax: 3,
      recoveryAccountMax: 2,
      otpWindowMs: 60_000,
      otpIpMax: 4,
      otpAccountMax: 3,
      failClosedInProd: true,
    },
  });

  // 1. Repeated failed sign-in attempts trigger cooldown on (ip + hashed account) ONLY, preventing cross-IP account-lockout DoS
  for (let i = 0; i < 3; i++) {
    const pre = await limiter.checkAuthAction('login', '198.51.100.10', 'victim@7anime.example');
    assert.equal(pre.allowed, true);
    await limiter.recordLoginOutcome('failure', '198.51.100.10', 'victim@7anime.example');
  }
  const blockedLogin = await limiter.checkAuthAction('login', '198.51.100.10', 'victim@7anime.example');
  assert.equal(blockedLogin.allowed, false);
  assert.ok(blockedLogin.retryAfterSec >= 1);

  // Victim logging in from legitimate IP B must NOT be locked out by attacker on IP A
  const victimOtherIp = await limiter.checkAuthAction('login', '198.51.100.99', 'victim@7anime.example');
  assert.equal(victimOtherIp.allowed, true);

  for (const key of redisData.keys()) {
    assert.equal(key.includes('victim@7anime.example'), false, 'Raw email must never be stored in Redis keys');
  }
  const attackerPairKey = `auth:rl:login:fail:ip_acct:198.51.100.10:${hashIdentifierForRateLimit('victim@7anime.example')}`;
  assert.ok(redisData.has(attackerPairKey));

  // Window expiration restores access cleanly
  fakeNow += 65_000;
  const afterExpiryLogin = await limiter.checkAuthAction('login', '198.51.100.10', 'victim@7anime.example');
  assert.equal(afterExpiryLogin.allowed, true);

  // Success on IP B clears ONLY IP B's failure counter, never attacker IP A or global IP fail tracker
  await limiter.recordLoginOutcome('failure', '198.51.100.10', 'victim@7anime.example');
  await limiter.recordLoginOutcome('failure', '198.51.100.99', 'victim@7anime.example');
  await limiter.recordLoginOutcome('success', '198.51.100.99', 'victim@7anime.example');
  assert.equal(
    (await limiter.peekLimit(`auth:rl:login:fail:ip_acct:198.51.100.99:${hashIdentifierForRateLimit('victim@7anime.example')}`, 3)).count,
    0
  );
  assert.equal((await limiter.peekLimit(attackerPairKey, 3)).count, 1);

  // 2. Multi-IP isolation & concurrent signup burst safety
  const concurrentSignups = await Promise.all(
    Array.from({ length: 5 }, (_, idx) => limiter.checkAuthAction('signup', '198.51.100.20', `u${idx}@example.com`))
  );
  assert.equal(concurrentSignups.filter((r) => r.allowed).length, 3);
  assert.equal(concurrentSignups.filter((r) => !r.allowed).length, 2);

  const otherIpSignup = await limiter.checkAuthAction('signup', '198.51.100.21', 'other@example.com');
  assert.equal(otherIpSignup.allowed, true);

  // 3. Repeated password recovery caps per (ip + account) without letting IP A exhaust victim on IP B
  assert.equal((await limiter.checkAuthAction('recovery', '198.51.100.30', 'reset@example.com')).allowed, true);
  assert.equal((await limiter.checkAuthAction('recovery', '198.51.100.30', 'reset@example.com')).allowed, true);
  const blockedSameIpRecovery = await limiter.checkAuthAction('recovery', '198.51.100.30', 'reset@example.com');
  assert.equal(blockedSameIpRecovery.allowed, false);
  assert.equal((await limiter.checkAuthAction('recovery', '198.51.100.31', 'reset@example.com')).allowed, true);

  // 4. Production fail-closed protection when Redis errors
  const brokenLimiter = new DistributedAuthRateLimiter({
    redisClient: {
      async evalAtomicCounter() {
        throw new Error('ECONNREFUSED');
      },
      async peekCounter() {
        throw new Error('ECONNREFUSED');
      },
      async deleteKey() {},
    },
    isProduction: () => true,
    policy: { failClosedInProd: true, recoveryIpMax: 5, recoveryWindowMs: 60_000 },
  });
  const outageResult = await brokenLimiter.checkAuthAction('recovery', '203.0.113.5', 'x@example.com');
  assert.equal(outageResult.allowed, false);
  assert.equal(outageResult.degradedUnavailable, true);
  assert.ok(outageResult.retryAfterSec >= 1);
});

test('Server-enforced email auth gateway observes GoTrue outcomes, enforces 429 + Retry-After, and removes client outcome tampering', async () => {
  const authRouteSrc = await fs.readFile(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../routes/auth.route.ts'),
    'utf8'
  );
  assert.equal(authRouteSrc.includes('/rate-limit/outcome'), false, 'Client-spoofable outcome route must stay removed');
  assert.equal(authRouteSrc.includes('/rate-limit/check'), false, 'Voluntary check route must stay removed');
  assert.equal(authRouteSrc.includes('requireClearance'), false, 'Turnstile clearance middleware must stay removed');
  assert.match(authRouteSrc, /authRouter\.post\('\/email\/login',\s*emailPasswordLogin\)/);
  assert.match(authRouteSrc, /authRouter\.post\('\/email\/signup',\s*emailSignup\)/);
  assert.match(authRouteSrc, /authRouter\.post\('\/email\/verify-otp',\s*emailVerifyOtp\)/);
  assert.match(authRouteSrc, /authRouter\.post\('\/email\/resend',\s*emailResendOtp\)/);
  assert.match(authRouteSrc, /authRouter\.post\('\/email\/recovery',\s*sendPasswordReset\)/);

  const origCreateEphemeral = supabaseService.createEphemeralAuthClient.bind(supabaseService);
  const origEnsure = supabaseService.ensureProfileForVerifiedUser;
  let badCredentialGoTrueCalls = 0;
  let forceSupabaseCaptchaMisconfig = false;

  supabaseService.createEphemeralAuthClient = () =>
    ({
      auth: {
        async signInWithPassword({ email, password }: any) {
          if (forceSupabaseCaptchaMisconfig) {
            return { data: { session: null, user: null }, error: { code: 'captcha_failed', message: 'captcha verification process failed', status: 400 } };
          }
          if (password === 'CorrectPass!123') {
            return {
              data: {
                session: {
                  access_token: 'gw-jwt-1',
                  refresh_token: 'gw-rt-1',
                  expires_at: Math.floor(Date.now() / 1000) + 3600,
                  expires_in: 3600,
                  token_type: 'bearer',
                  user: { id: 'u-gw-1', email, email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: { provider: 'email' } },
                },
                user: { id: 'u-gw-1', email, email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: { provider: 'email' } },
              },
              error: null,
            };
          }
          badCredentialGoTrueCalls += 1;
          return { data: { session: null, user: null }, error: { code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 } };
        },
        async verifyOtp() {
          return { data: { session: null, user: null }, error: { code: 'otp_expired', message: 'Token expired', status: 400 } };
        },
        async resend() {
          return { error: null };
        },
      },
    }) as any;
  supabaseService.ensureProfileForVerifiedUser = async () => ({ success: true });

  try {
    const email = `gw-brute-${Date.now()}@7anime.example`;
    const attackerIp = `198.51.100.${(Date.now() % 180) + 10}`;
    const otherIp = `203.0.113.${(Date.now() % 180) + 10}`;

    // If Supabase Dashboard CAPTCHA is mistakenly left enabled, backend surfaces explicit 503 configuration error without burning credential attempts
    forceSupabaseCaptchaMisconfig = true;
    const misconfigRes = createMockRes();
    await emailPasswordLogin(
      { ip: attackerIp, body: { email, password: 'Wrong!' } } as unknown as Request,
      misconfigRes.res
    );
    assert.equal(misconfigRes.getStatus(), 503);
    assert.equal(misconfigRes.getBody()?.errorCode, 'supabase_captcha_enabled');
    forceSupabaseCaptchaMisconfig = false;

    // Server observes 5 bad credentials from GoTrue and blocks attempt 6 BEFORE reaching GoTrue (HTTP 429 + Retry-After)
    const attemptStatuses: number[] = [];
    let finalHeaders: Record<string, string> = {};
    for (let i = 0; i < 6; i++) {
      const m = createMockRes();
      await emailPasswordLogin(
        { ip: attackerIp, body: { email, password: 'WrongPassword!' } } as unknown as Request,
        m.res
      );
      attemptStatuses.push(m.getStatus());
      finalHeaders = m.getHeaders();
    }
    assert.equal(badCredentialGoTrueCalls, 5, '6th attempt must be blocked before calling GoTrue');
    assert.deepEqual(attemptStatuses, [401, 401, 401, 401, 401, 429]);
    assert.ok(Number(finalHeaders['retry-after']) >= 1);

    // Legitimate user from another IP is NOT locked out and receives HttpOnly SameSite=Lax cookie + session
    const validRes = createMockRes();
    await emailPasswordLogin(
      { ip: otherIp, body: { email, password: 'CorrectPass!123' } } as unknown as Request,
      validRes.res
    );
    assert.equal(validRes.getStatus(), 200);
    assert.equal(validRes.getBody()?.success, true);
    assert.equal(validRes.getBody()?.session?.access_token, 'gw-jwt-1');

    // Gateway signup/otp/resend reject malformed input cleanly without needing form CAPTCHA tokens
    const badSignup = createMockRes();
    await emailSignup({ ip: attackerIp, body: { email: 'bad', username: 'a', password: '123' } } as unknown as Request, badSignup.res);
    assert.equal(badSignup.getStatus(), 400);

    const badOtp = createMockRes();
    await emailVerifyOtp({ ip: attackerIp, body: { email, token: 'abc' } } as unknown as Request, badOtp.res);
    assert.equal(badOtp.getStatus(), 400);

    const okResend = createMockRes();
    await emailResendOtp({ ip: attackerIp, body: { email }, headers: {} } as unknown as Request, okResend.res);
    assert.equal(okResend.getStatus(), 200);
  } finally {
    supabaseService.createEphemeralAuthClient = origCreateEphemeral;
    supabaseService.ensureProfileForVerifiedUser = origEnsure;
  }
});

test('14. Backend CORS origins and Google OAuth state round-trip preserve custom domains alongside Vercel & localhost', async () => {
  const prodOrigins = parseCorsOrigins(undefined, undefined, 'production');
  assert.ok(prodOrigins.includes('https://www.7anime.qd.je'));
  assert.ok(prodOrigins.includes('https://7anime.qd.je'));
  assert.ok(prodOrigins.includes('https://7anime-new.pages.dev'));
  assert.ok(prodOrigins.includes('https://7anime-new.vercel.app'));
  assert.equal(prodOrigins.includes('http://localhost:5173'), false);

  const devOrigins = parseCorsOrigins(
    'https://preview.example.com/',
    'https://alt.example.org, https://www.7anime.qd.je/',
    'development'
  );
  assert.ok(devOrigins.includes('https://www.7anime.qd.je'));
  assert.ok(devOrigins.includes('https://7anime.qd.je'));
  assert.ok(devOrigins.includes('https://7anime-new.vercel.app'));
  assert.ok(devOrigins.includes('http://localhost:5173'));
  assert.ok(devOrigins.includes('https://preview.example.com'));
  assert.ok(devOrigins.includes('https://alt.example.org'));

  const origAuthClientId = config.googleAuthClientId;
  const origAuthSecret = config.googleAuthClientSecret;
  config.googleAuthClientId = 'test-google-client-id.apps.googleusercontent.com';
  config.googleAuthClientSecret = 'test-google-client-secret';

  try {
    // Whitelisted origins (custom domain www, apex, Vercel, dev localhost) are encoded in state and preserved
    for (const origin of [
      'https://www.7anime.qd.je',
      'https://7anime.qd.je',
      'https://7anime-new.pages.dev',
      'https://7anime-new.vercel.app',
      'http://localhost:5173',
    ]) {
      let redirectedTo = '';
      let stateCookie = '';
      await initiateGoogleOAuth(
        {
          protocol: 'https',
          headers: {},
          query: { redirect: origin },
          get: () => 'sevenanime-new.onrender.com',
        } as unknown as Request,
        {
          cookie(_name: string, val: string) {
            stateCookie = val;
            return this;
          },
          redirect(url: string) {
            redirectedTo = url;
          },
          status() {
            return this;
          },
          json() {
            return this;
          },
        } as unknown as Response
      );

      const authUrl = new URL(redirectedTo);
      const stateParam = authUrl.searchParams.get('state') || '';
      assert.equal(stateParam, stateCookie);
      assert.equal(decodeOriginFromOAuthState(stateParam), origin);

      // Even if cookie is missing on callback error, validated initiating origin is recovered from state
      let errRedirect = '';
      await handleGoogleOAuthCallback(
        {
          protocol: 'https',
          headers: {},
          query: { error: 'access_denied', state: stateParam },
          get: () => 'sevenanime-new.onrender.com',
        } as unknown as Request,
        {
          clearCookie() {
            return this;
          },
          redirect(url: string) {
            errRedirect = url;
          },
          status() {
            return this;
          },
          json() {
            return this;
          },
        } as unknown as Response
      );
      assert.ok(errRedirect.startsWith(`${origin}/?auth_error=`), `Expected ${errRedirect} to start with ${origin}`);

      // Valid callback with error=access_denied and matching cookie also returns to initiating origin
      let urlJson: any = null;
      await getGoogleOAuthUrl(
        {
          protocol: 'https',
          headers: { referer: `${origin}/anime` },
          query: {},
          get: (h: string) => (h.toLowerCase() === 'host' ? 'sevenanime-new.onrender.com' : undefined),
        } as unknown as Request,
        {
          cookie() {
            return this;
          },
          status() {
            return this;
          },
          json(body: any) {
            urlJson = body;
            return this;
          },
        } as unknown as Response
      );
      const jsonState = new URL(urlJson.url).searchParams.get('state');
      assert.equal(decodeOriginFromOAuthState(jsonState), origin);
    }

    // Untrusted external redirect target must be rejected
    const fallback = resolveClientRedirectOrigin({
      protocol: 'https',
      headers: {},
      query: { redirect: 'https://evil-phishing.example/steal' },
      get: () => 'sevenanime-new.onrender.com',
    } as unknown as Request);
    assert.notEqual(fallback, 'https://evil-phishing.example');
    assert.ok(config.corsOrigins.includes(fallback));
    assert.equal(decodeOriginFromOAuthState(`nonce.${Buffer.from('https://evil-phishing.example').toString('base64url')}`), null);

    // Production cookies must set sameSite='none', secure=true across ticket exchange & logout for cross-origin Cloudflare Pages -> Render
    const origNodeEnv = config.nodeEnv;
    config.nodeEnv = 'production';
    try {
      const prodTicket = `prod-cookie-${Date.now()}`;
      await authStore.saveAuthTicket(prodTicket, {
        ticket: prodTicket,
        session: {
          access_token: 'prod-jwt',
          refresh_token: 'prod-rt',
          expires_in: 3600,
          token_type: 'bearer',
          user: { id: 'u-prod', email: 'prod@7anime.example' },
        },
        createdAt: Date.now(),
      });
      const setCookies: Array<{ name: string; opts: any }> = [];
      const clearedCookies: Array<{ name: string; opts: any }> = [];
      await exchangeAuthTicket(
        { body: { ticket: prodTicket } } as unknown as Request,
        {
          cookie(name: string, _val: string, opts: any) {
            setCookies.push({ name, opts });
            return this;
          },
          status() {
            return this;
          },
          json() {
            return this;
          },
        } as unknown as Response
      );
      await logout(
        { headers: {} } as unknown as Request,
        {
          clearCookie(name: string, opts: any) {
            clearedCookies.push({ name, opts });
            return this;
          },
          json() {
            return this;
          },
        } as unknown as Response
      );
      const tokenSet = setCookies.find((c) => c.name === 'sevenanime_token');
      const tokenCleared = clearedCookies.find((c) => c.name === 'sevenanime_token');
      assert.equal(tokenSet?.opts?.sameSite, 'none');
      assert.equal(tokenSet?.opts?.secure, true);
      assert.equal(tokenSet?.opts?.httpOnly, true);
      assert.equal(tokenSet?.opts?.path, '/');
      assert.equal(tokenCleared?.opts?.sameSite, 'none');
      assert.equal(tokenCleared?.opts?.secure, true);
      assert.equal(tokenCleared?.opts?.path, '/');

      // Email password login & OTP verification in production must also issue cross-origin SameSite=None; Secure cookies
      const origCreateEphemeral = supabaseService.createEphemeralAuthClient.bind(supabaseService);
      const origEnsure = supabaseService.ensureProfileForVerifiedUser;
      supabaseService.createEphemeralAuthClient = () =>
        ({
          auth: {
            async signInWithPassword({ email }: any) {
              return {
                data: {
                  session: {
                    access_token: 'prod-email-jwt',
                    refresh_token: 'prod-email-rt',
                    expires_in: 3600,
                    token_type: 'bearer',
                    user: { id: 'u-email', email, email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: { provider: 'email' } },
                  },
                  user: { id: 'u-email', email, email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: { provider: 'email' } },
                },
                error: null,
              };
            },
            async verifyOtp({ email }: any) {
              return {
                data: {
                  session: {
                    access_token: 'prod-otp-jwt',
                    refresh_token: 'prod-otp-rt',
                    expires_in: 3600,
                    token_type: 'bearer',
                    user: { id: 'u-otp', email, email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: { provider: 'email' } },
                  },
                  user: { id: 'u-otp', email, email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: { provider: 'email' } },
                },
                error: null,
              };
            },
          },
        }) as any;
      supabaseService.ensureProfileForVerifiedUser = async () => ({ success: true });
      try {
        const emailSetCookies: Array<{ name: string; opts: any }> = [];
        await emailPasswordLogin(
          { ip: `198.51.100.${(Date.now() % 180) + 10}`, body: { email: 'prod-email@7anime.example', password: 'Password!123' } } as unknown as Request,
          {
            setHeader() {
              return this;
            },
            cookie(name: string, _val: string, opts: any) {
              emailSetCookies.push({ name, opts });
              return this;
            },
            status() {
              return this;
            },
            json() {
              return this;
            },
          } as unknown as Response
        );
        const otpSetCookies: Array<{ name: string; opts: any }> = [];
        await emailVerifyOtp(
          { ip: `198.51.100.${((Date.now() + 7) % 180) + 10}`, body: { email: 'prod-otp@7anime.example', token: '123456' } } as unknown as Request,
          {
            setHeader() {
              return this;
            },
            cookie(name: string, _val: string, opts: any) {
              otpSetCookies.push({ name, opts });
              return this;
            },
            status() {
              return this;
            },
            json() {
              return this;
            },
          } as unknown as Response
        );
        for (const list of [emailSetCookies, otpSetCookies]) {
          const c = list.find((item) => item.name === 'sevenanime_token');
          assert.equal(c?.opts?.httpOnly, true);
          assert.equal(c?.opts?.secure, true);
          assert.equal(c?.opts?.sameSite, 'none');
          assert.equal(c?.opts?.path, '/');
        }
      } finally {
        supabaseService.createEphemeralAuthClient = origCreateEphemeral;
        supabaseService.ensureProfileForVerifiedUser = origEnsure;
      }
    } finally {
      config.nodeEnv = origNodeEnv;
    }
  } finally {
    config.googleAuthClientId = origAuthClientId;
    config.googleAuthClientSecret = origAuthSecret;
  }
});
