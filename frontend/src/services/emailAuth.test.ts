import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { UserProfileResponse } from './apiClient.ts';
import {
  EmailAuthManager,
  maskEmailAddress,
  type AuthErrorLike,
  type AuthSessionLike,
  type EmailAuthAdapter,
} from './emailAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface SimAuthUser {
  id: string;
  email: string;
  passwordHash: string | null; // null for OAuth-only users (e.g. Google-only)
  provider: 'email' | 'google' | 'discord';
  emailConfirmed: boolean;
  emailConfirmedAt: string | null;
  username: string;
  createdAt: string;
}

interface SimOtpEntry {
  code: string;
  expiresAt: number;
  used: boolean;
}

/**
 * Mocked Supabase Auth + PostgreSQL profiles + backend `/api/auth/me` harness
 * for unit testing all signup/OTP/login flows without hitting production Supabase.
 */
function createAuthHarness() {
  const authUsers = new Map<string, SimAuthUser>();
  const publicProfiles = new Map<string, { id: string; email: string; username: string }>();
  const pendingOtps = new Map<string, SimOtpEntry>();
  const activeTokens = new Map<string, string>(); // access_token -> userId

  let storedSession: AuthSessionLike | null = null;
  let supabaseSession: AuthSessionLike | null = null;
  let requireEmailConfirmation = true;
  let simulateObfuscatedExistingSignup = false;
  let simulateResendRateLimit = false;
  let rejectBackendMe = false;

  const counters = {
    signInWithPasswordCalls: 0,
    signUpCalls: 0,
    verifyOtpCalls: 0,
    usernameCheckCalls: 0,
    resetPasswordCalls: 0,
    resendCalls: 0,
    backendVerifyCalls: 0,
    signOutCalls: 0,
  };

  function seedUser(user: Omit<SimAuthUser, 'createdAt' | 'emailConfirmedAt'> & { emailConfirmedAt?: string | null }) {
    const createdAt = '2026-01-01T00:00:00.000Z';
    const rec: SimAuthUser = {
      ...user,
      createdAt,
      emailConfirmedAt: user.emailConfirmed ? (user.emailConfirmedAt ?? createdAt) : null,
    };
    authUsers.set(rec.email.toLowerCase(), rec);
    publicProfiles.set(rec.id, {
      id: rec.id,
      email: rec.email,
      username: rec.username,
    });
  }

  function makeSessionFor(user: SimAuthUser, tokenSuffix = Math.random().toString(36).slice(2)): AuthSessionLike {
    const token = `tok_${user.id}_${tokenSuffix}`;
    activeTokens.set(token, user.id);
    return {
      access_token: token,
      refresh_token: `ref_${user.id}_${tokenSuffix}`,
      expires_in: 3600,
      token_type: 'bearer',
      user: {
        id: user.id,
        email: user.email,
        app_metadata: { provider: user.provider, providers: [user.provider] },
        user_metadata: {
          username: user.username,
          email_verified: user.emailConfirmed,
        },
        created_at: user.createdAt,
        email_confirmed_at: user.emailConfirmedAt,
        identities: [{ provider: user.provider }],
      },
    };
  }

  const adapter: EmailAuthAdapter = {
    async checkUsernameAvailability(username) {
      counters.usernameCheckCalls += 1;
      const lower = username.trim().toLowerCase();
      for (const prof of publicProfiles.values()) {
        if (prof.username.toLowerCase() === lower) {
          return { available: false };
        }
      }
      return { available: true };
    },

    async signInWithPassword(email, password) {
      counters.signInWithPasswordCalls += 1;
      const found = authUsers.get(email.trim().toLowerCase());
      if (!found || found.passwordHash === null || found.passwordHash !== password) {
        return {
          data: { session: null, user: null },
          error: {
            message: 'Invalid login credentials',
            code: 'invalid_credentials',
            status: 400,
          },
        };
      }
      if (!found.emailConfirmed || !found.emailConfirmedAt) {
        return {
          data: { session: null, user: null },
          error: {
            message: 'Email not confirmed',
            code: 'email_not_confirmed',
            status: 400,
          },
        };
      }
      const session = makeSessionFor(found);
      supabaseSession = session;
      return {
        data: { session, user: session.user },
        error: null,
      };
    },

    async signUp({ email, password, username }) {
      counters.signUpCalls += 1;
      const key = email.trim().toLowerCase();
      if (authUsers.has(key)) {
        if (simulateObfuscatedExistingSignup) {
          // Matches Supabase GoTrue behavior when anti-enumeration is active
          return {
            data: {
              session: null,
              user: {
                id: '00000000-0000-0000-0000-000000000000',
                email: key,
                identities: [],
              },
            },
            error: null,
          };
        }
        return {
          data: { session: null, user: null },
          error: { message: 'User already registered', code: 'user_already_exists', status: 422 },
        };
      }
      const newUser: SimAuthUser = {
        id: `uuid-${authUsers.size + 1}`,
        email: key,
        passwordHash: password,
        provider: 'email',
        emailConfirmed: !requireEmailConfirmation,
        emailConfirmedAt: !requireEmailConfirmation ? new Date().toISOString() : null,
        username,
        createdAt: new Date().toISOString(),
      };
      authUsers.set(key, newUser);
      // Simulates handle_new_user() trigger creating one profile row per auth.users.id
      if (!publicProfiles.has(newUser.id)) {
        publicProfiles.set(newUser.id, { id: newUser.id, email: key, username });
      }

      if (requireEmailConfirmation) {
        pendingOtps.set(key, {
          code: '482913',
          expiresAt: Date.now() + 10 * 60 * 1000,
          used: false,
        });
        return {
          data: {
            session: null,
            user: {
              id: newUser.id,
              email: newUser.email,
              email_confirmed_at: null,
              app_metadata: { provider: 'email' },
              user_metadata: { username },
              identities: [{ provider: 'email' }],
            },
          },
          error: null,
        };
      }

      const session = makeSessionFor(newUser);
      supabaseSession = session;
      return {
        data: { session, user: session.user },
        error: null,
      };
    },

    async verifyOtp({ email, token, type }) {
      counters.verifyOtpCalls += 1;
      assert.equal(type, 'signup');
      const key = email.trim().toLowerCase();
      const otp = pendingOtps.get(key);
      const user = authUsers.get(key);

      if (!otp || !user || otp.used || otp.code !== token) {
        return {
          data: { session: null, user: null },
          error: { message: 'Token has expired or is invalid', code: 'otp_expired', status: 403 },
        };
      }

      if (Date.now() > otp.expiresAt) {
        return {
          data: { session: null, user: null },
          error: { message: 'Token has expired', code: 'otp_expired', status: 403 },
        };
      }

      otp.used = true;
      user.emailConfirmed = true;
      user.emailConfirmedAt = new Date().toISOString();

      const session = makeSessionFor(user);
      supabaseSession = session;
      return {
        data: { session, user: session.user },
        error: null,
      };
    },

    async resetPasswordForEmail(): Promise<{ error: AuthErrorLike | null }> {
      counters.resetPasswordCalls += 1;
      return { error: null };
    },

    async resendVerificationEmail(email): Promise<{ error: AuthErrorLike | null }> {
      counters.resendCalls += 1;
      if (simulateResendRateLimit) {
        return {
          error: {
            message: 'For security purposes, you can only request this after 60 seconds.',
            code: 'over_email_send_rate_limit',
            status: 429,
          },
        };
      }
      const key = email.trim().toLowerCase();
      if (authUsers.has(key)) {
        pendingOtps.set(key, {
          code: '739104',
          expiresAt: Date.now() + 10 * 60 * 1000,
          used: false,
        });
      }
      return { error: null };
    },

    async updateUserPassword(newPassword) {
      if (!supabaseSession) {
        return { error: { message: 'Auth session missing', status: 401 } };
      }
      const u = Array.from(authUsers.values()).find((x) => x.id === supabaseSession?.user.id);
      if (u) u.passwordHash = newPassword;
      return { error: null };
    },

    async getSupabaseSession() {
      return supabaseSession;
    },

    async refreshSupabaseSession() {
      return null;
    },

    async signOutSupabase() {
      counters.signOutCalls += 1;
      if (supabaseSession) {
        activeTokens.delete(supabaseSession.access_token);
      }
      supabaseSession = null;
    },

    saveSession(session) {
      storedSession = session;
    },

    clearSession() {
      if (storedSession) {
        activeTokens.delete(storedSession.access_token);
      }
      storedSession = null;
    },

    async verifyBackendSession(): Promise<UserProfileResponse | null> {
      counters.backendVerifyCalls += 1;
      if (rejectBackendMe || !storedSession?.access_token) return null;
      const uid = activeTokens.get(storedSession.access_token);
      if (!uid) return null;
      const found = Array.from(authUsers.values()).find((u) => u.id === uid);
      if (!found || !found.emailConfirmedAt) return null;
      const prof = publicProfiles.get(uid);
      return {
        user: {
          id: found.id,
          email: found.email,
          createdAt: found.createdAt,
          email_confirmed_at: found.emailConfirmedAt,
          app_metadata: { provider: found.provider, providers: [found.provider] },
          user_metadata: { username: found.username, email_verified: found.emailConfirmed },
        },
        profile: {
          id: found.id,
          email: found.email,
          username: prof?.username || found.username,
          displayName: prof?.username || found.username,
        },
      };
    },

    async restoreBackendSession() {
      if (!storedSession?.access_token) return null;
      return this.verifyBackendSession();
    },
  };

  return {
    manager: new EmailAuthManager(adapter),
    authUsers,
    publicProfiles,
    pendingOtps,
    activeTokens,
    counters,
    seedUser,
    getStoredSession: () => storedSession,
    getSupabaseSessionSync: () => supabaseSession,
    setSupabaseSession: (s: AuthSessionLike | null) => {
      supabaseSession = s;
    },
    setStoredSession: (s: AuthSessionLike | null) => {
      storedSession = s;
    },
    setRequireEmailConfirmation: (v: boolean) => {
      requireEmailConfirmation = v;
    },
    setSimulateObfuscatedExistingSignup: (v: boolean) => {
      simulateObfuscatedExistingSignup = v;
    },
    setSimulateResendRateLimit: (v: boolean) => {
      simulateResendRateLimit = v;
    },
    setRejectBackendMe: (v: boolean) => {
      rejectBackendMe = v;
    },
  };
}

test('1. Existing verified user login succeeds and verifies backend session', async () => {
  const h = createAuthHarness();
  h.seedUser({
    id: '11111111-1111-4111-8111-111111111111',
    email: 'otaku@7anime.example',
    passwordHash: 'StrongPass123!',
    provider: 'email',
    emailConfirmed: true,
    username: 'OtakuUser',
  });

  const res = await h.manager.loginWithEmailPassword('otaku@7anime.example', 'StrongPass123!');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.meData.user.id, '11111111-1111-4111-8111-111111111111');
    assert.ok(res.meData.user.email_confirmed_at);
  }
  assert.equal(h.counters.signInWithPasswordCalls, 1);
  assert.equal(h.counters.backendVerifyCalls, 1);
});

test('2. Existing email + incorrect password is rejected without creating records or session', async () => {
  const h = createAuthHarness();
  h.seedUser({
    id: '11111111-1111-4111-8111-111111111111',
    email: 'otaku@7anime.example',
    passwordHash: 'StrongPass123!',
    provider: 'email',
    emailConfirmed: true,
    username: 'OtakuUser',
  });

  const res = await h.manager.loginWithEmailPassword('otaku@7anime.example', 'WrongPassword!');
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, 'invalid_credentials');
  }
  assert.equal(h.getStoredSession(), null);
  assert.equal(h.authUsers.size, 1);
  assert.equal(h.publicProfiles.size, 1);
  assert.equal(h.counters.signUpCalls, 0);
});

test('3. Non-existent email login is rejected and creates no auth.users or profiles row', async () => {
  const h = createAuthHarness();
  const res = await h.manager.loginWithEmailPassword('nobody@nonexistent.example', 'AnyPassword123!');
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, 'invalid_credentials');
    assert.doesNotMatch(res.error, /not found|does not exist|no user/i);
  }
  assert.equal(h.getStoredSession(), null);
  assert.equal(h.authUsers.size, 0);
  assert.equal(h.publicProfiles.size, 0);
});

test('4. Empty email, invalid email format, and empty password fail validation before hitting Auth', async () => {
  const h = createAuthHarness();

  const emptyEmail = await h.manager.loginWithEmailPassword('   ', 'StrongPass123!');
  assert.equal(emptyEmail.ok, false);

  const invalidEmail = await h.manager.loginWithEmailPassword('not-an-email', 'StrongPass123!');
  assert.equal(invalidEmail.ok, false);

  const emptyPass = await h.manager.loginWithEmailPassword('otaku@7anime.example', '');
  assert.equal(emptyPass.ok, false);

  assert.equal(h.counters.signInWithPasswordCalls, 0);
});

test('5. Google-only account + password login is rejected safely with OAuth guidance', async () => {
  const h = createAuthHarness();
  h.seedUser({
    id: '22222222-2222-4222-8222-222222222222',
    email: 'googleuser@gmail.com',
    passwordHash: null,
    provider: 'google',
    emailConfirmed: true,
    username: 'GoogleViewer',
  });

  const res = await h.manager.loginWithEmailPassword('googleuser@gmail.com', 'AttemptedPass123!');
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, 'invalid_credentials');
    assert.match(res.error, /Google|Discord/i);
  }
  assert.equal(h.getStoredSession(), null);
});

test('6. New email + valid details immediately logs user in (both with data.session and with !data.session signInWithPassword fallback)', async () => {
  const h = createAuthHarness();
  h.setRequireEmailConfirmation(false);

  const reg = await h.manager.registerWithEmailPassword({
    username: 'New_User_99',
    email: 'newuser@7anime.example',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });

  assert.equal(reg.ok, true);
  if (reg.ok) {
    assert.equal(reg.needsEmailVerification, false);
    assert.equal(reg.email, 'newuser@7anime.example');
    assert.equal(reg.meData.profile.username, 'New_User_99');
    assert.ok(reg.session.access_token);
  }
  assert.equal(h.publicProfiles.size, 1);
  assert.ok(h.getStoredSession()?.access_token);

  // When signUp returns data.user with session: null, registerWithEmailPassword must immediately call signInWithPassword
  let fallbackSignInCalls = 0;
  const fallbackSession: AuthSessionLike = {
    access_token: 'fallback_signup_jwt',
    refresh_token: 'fallback_signup_rt',
    expires_in: 3600,
    token_type: 'bearer',
    user: {
      id: 'uuid-auto-fallback',
      email: 'autosignin@7anime.example',
      email_confirmed_at: null,
      app_metadata: { provider: 'email' },
      user_metadata: { username: 'InstantHero' },
    },
  };
  const fallbackMgr = new EmailAuthManager({
    async signInWithPassword(email, password) {
      fallbackSignInCalls += 1;
      assert.equal(email, 'autosignin@7anime.example');
      assert.equal(password, 'Password123!');
      return { data: { session: fallbackSession, user: fallbackSession.user }, error: null };
    },
    async signUp({ email }) {
      return {
        data: {
          session: null,
          user: { id: 'uuid-auto-fallback', email, email_confirmed_at: null, identities: [{ provider: 'email' }] },
        },
        error: null,
      };
    },
    async verifyOtp() {
      return { data: { session: null, user: null }, error: null };
    },
    async checkUsernameAvailability() {
      return { available: true };
    },
    async resetPasswordForEmail() {
      return { error: null };
    },
    async resendVerificationEmail() {
      return { error: null };
    },
    async updateUserPassword() {
      return { error: null };
    },
    async getSupabaseSession() {
      return fallbackSession;
    },
    async refreshSupabaseSession() {
      return null;
    },
    async signOutSupabase() {},
    saveSession() {},
    clearSession() {},
    async verifyBackendSession() {
      return null;
    },
    async restoreBackendSession() {
      return null;
    },
  });

  const autoRes = await fallbackMgr.registerWithEmailPassword({
    username: 'InstantHero',
    email: 'autosignin@7anime.example',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  assert.equal(fallbackSignInCalls, 1);
  assert.equal(autoRes.ok, true);
  if (autoRes.ok) {
    assert.equal(autoRes.needsEmailVerification, false);
    assert.equal(autoRes.session.access_token, 'fallback_signup_jwt');
    assert.equal(autoRes.meData.profile.username, 'InstantHero');
  }
});

test('6b. Concurrent duplicate verifySignupOtp requests deduplicate into a single verifyOtp call', async () => {
  const h = createAuthHarness();
  h.seedUser({
    id: 'uuid-double-click',
    email: 'double@7anime.example',
    passwordHash: 'Password123!',
    provider: 'email',
    emailConfirmed: false,
    username: 'DoubleClickUser',
  });
  h.pendingOtps.set('double@7anime.example', {
    code: '482913',
    expiresAt: Date.now() + 10 * 60 * 1000,
    used: false,
  });

  const [r1, r2] = await Promise.all([
    h.manager.verifySignupOtp('double@7anime.example', '482913'),
    h.manager.verifySignupOtp('double@7anime.example', '482913'),
  ]);

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(h.counters.verifyOtpCalls, 1);
});

test('7. Wrong OTP and expired OTP are rejected and never activate account or session', async () => {
  const h = createAuthHarness();
  h.seedUser({
    id: 'uuid-otp-tester',
    email: 'otptest@7anime.example',
    passwordHash: 'Password123!',
    provider: 'email',
    emailConfirmed: false,
    username: 'OtpTester',
  });
  h.pendingOtps.set('otptest@7anime.example', {
    code: '482913',
    expiresAt: Date.now() + 10 * 60 * 1000,
    used: false,
  });

  // Malformed OTP fails validation
  const shortOtp = await h.manager.verifySignupOtp('otptest@7anime.example', '123');
  assert.equal(shortOtp.ok, false);
  if (!shortOtp.ok) assert.equal(shortOtp.code, 'validation_error');
  assert.equal(h.counters.verifyOtpCalls, 0);

  // Wrong 6-digit OTP is rejected
  const wrongOtp = await h.manager.verifySignupOtp('otptest@7anime.example', '000000');
  assert.equal(wrongOtp.ok, false);
  assert.equal(h.authUsers.get('otptest@7anime.example')?.emailConfirmed, false);
  assert.equal(h.getStoredSession(), null);

  // Expired OTP is rejected
  h.pendingOtps.get('otptest@7anime.example')!.expiresAt = Date.now() - 1000;
  const expiredOtp = await h.manager.verifySignupOtp('otptest@7anime.example', '482913');
  assert.equal(expiredOtp.ok, false);
  if (!expiredOtp.ok) assert.equal(expiredOtp.code, 'expired_otp');
  assert.equal(h.authUsers.get('otptest@7anime.example')?.emailConfirmed, false);
  assert.equal(h.getStoredSession(), null);
});

test('8. Existing email signup, duplicate username (case-insensitive), and password mismatch are rejected', async () => {
  const h = createAuthHarness();
  h.seedUser({
    id: '11111111-1111-4111-8111-111111111111',
    email: 'existing@7anime.example',
    passwordHash: 'StrongPass123!',
    provider: 'email',
    emailConfirmed: true,
    username: 'KuroHero',
  });

  // Password mismatch rejected without hitting Auth
  const mismatch = await h.manager.registerWithEmailPassword({
    username: 'UniqueName',
    email: 'fresh@7anime.example',
    password: 'Password123!',
    confirmPassword: 'DifferentPassword123!',
  });
  assert.equal(mismatch.ok, false);
  assert.equal(h.counters.signUpCalls, 0);

  // Duplicate username (case-insensitive) rejected before hitting Auth
  const dupUser = await h.manager.registerWithEmailPassword({
    username: 'kurohero',
    email: 'fresh@7anime.example',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  assert.equal(dupUser.ok, false);
  if (!dupUser.ok) assert.match(dupUser.error, /username is already taken/i);
  assert.equal(h.counters.signUpCalls, 0);

  // Existing email signup rejected when GoTrue returns user_already_exists
  const dupEmailErr = await h.manager.registerWithEmailPassword({
    username: 'AnotherName1',
    email: 'existing@7anime.example',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  assert.equal(dupEmailErr.ok, false);
  assert.equal(h.authUsers.size, 1);

  // Existing email signup rejected even when GoTrue returns obfuscated identities: []
  h.setSimulateObfuscatedExistingSignup(true);
  const dupEmailObfuscated = await h.manager.registerWithEmailPassword({
    username: 'AnotherName2',
    email: 'existing@7anime.example',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  assert.equal(dupEmailObfuscated.ok, false);
  assert.equal(h.authUsers.size, 1);
});

test('9. Resend verification helper works with masked email and surfaces rate limits cleanly', async () => {
  const h = createAuthHarness();
  h.seedUser({
    id: 'uuid-resend-user',
    email: 'resend.test@7anime.example',
    passwordHash: 'Password123!',
    provider: 'email',
    emailConfirmed: false,
    username: 'ResendUser',
  });

  const okResend = await h.manager.resendSignupVerification('resend.test@7anime.example');
  assert.equal(okResend.ok, true);
  if (okResend.ok) {
    assert.ok(okResend.message.includes('r******t@7****e.example'));
  }

  // New OTP from resend verifies cleanly
  const otpAfterResend = await h.manager.verifySignupOtp('resend.test@7anime.example', '739104');
  assert.equal(otpAfterResend.ok, true);

  // Rate limit error is surfaced without leaking details
  h.setSimulateResendRateLimit(true);
  const limited = await h.manager.resendSignupVerification('resend.test@7anime.example');
  assert.equal(limited.ok, false);
  if (!limited.ok) assert.match(limited.error, /wait a moment/i);
});

test('10. Session restoration rejects unverified/invalid sessions and preserves verified Google sessions', async () => {
  const h = createAuthHarness();
  h.seedUser({
    id: '33333333-3333-4333-8333-333333333333',
    email: 'restored@7anime.example',
    passwordHash: null,
    provider: 'google',
    emailConfirmed: true,
    username: 'GoogleRestored',
  });
  h.seedUser({
    id: '44444444-4444-4444-8444-444444444444',
    email: 'unverified@7anime.example',
    passwordHash: 'Password123!',
    provider: 'email',
    emailConfirmed: false,
    username: 'UnverifiedUser',
  });

  // Even if an unverified user object sits in Supabase storage, restoreVerifiedSession must reject & clear it
  h.setSupabaseSession({
    access_token: 'unverified_tok',
    user: {
      id: '44444444-4444-4444-8444-444444444444',
      email: 'unverified@7anime.example',
      email_confirmed_at: null,
      app_metadata: { provider: 'email' },
    },
  });
  const unverifiedRestore = await h.manager.restoreVerifiedSession();
  assert.equal(unverifiedRestore.status, 'unauthenticated');
  assert.equal(h.getStoredSession(), null);
  assert.equal(h.getSupabaseSessionSync(), null);

  // Valid verified Google OAuth session restores properly
  const validToken = 'valid_google_session_jwt';
  h.activeTokens.set(validToken, '33333333-3333-4333-8333-333333333333');
  h.setStoredSession({
    access_token: validToken,
    user: {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'restored@7anime.example',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      app_metadata: { provider: 'google' },
      user_metadata: { email_verified: true },
    },
  });

  const okRestore = await h.manager.restoreVerifiedSession();
  assert.equal(okRestore.status, 'authenticated');
  if (okRestore.status === 'authenticated') {
    assert.equal(okRestore.fallbackProvider, 'google');
    assert.equal(okRestore.meData.user.id, '33333333-3333-4333-8333-333333333333');
  }
});

test('11. Email masking & instant-login signup UI checks (OTP gate removed from Dialogs.tsx)', async () => {
  assert.equal(maskEmailAddress('zoro.fan@domain.com'), 'z******n@d****n.com');
  assert.equal(maskEmailAddress('a@b.io'), 'a***@b***.io');
  assert.equal(maskEmailAddress('ab@xy.co'), 'a*@x*.co');

  const dialogsSrc = await fs.readFile(path.resolve(__dirname, '../components/Dialogs.tsx'), 'utf8');
  const appContextSrc = await fs.readFile(path.resolve(__dirname, '../context/AppContext.tsx'), 'utf8');

  assert.doesNotMatch(appContextSrc, /KuroViewer|ZenithPM|AniSyncer|`u-\$\{Date\.now\(\)\}`/);
  assert.doesNotMatch(dialogsSrc, /signIn\('email'/);
  assert.doesNotMatch(appContextSrc, /useState<UserProfile \| null>\(\(\)\s*=>/);
  assert.doesNotMatch(dialogsSrc, /verify_email_notice/);
  assert.doesNotMatch(dialogsSrc, /emailAuth\.verifySignupOtp/);
  assert.doesNotMatch(dialogsSrc, /one-time-code/);
  assert.match(dialogsSrc, /emailAuth\.registerWithEmailPassword/);
  assert.match(dialogsSrc, /applyVerifiedAuthSession\(result\.meData,\s*'email'/);
});

test('12. Signup database error handling: 23505 username collision maps cleanly while unrelated DB errors do not blame username or leak SQL', async () => {
  const mkCustomManager = (signUpError: AuthErrorLike, usernameAvailableAfter = true) =>
    new EmailAuthManager({
      async signInWithPassword() {
        return { data: { session: null, user: null }, error: null };
      },
      async signUp() {
        return { data: { session: null, user: null }, error: signUpError };
      },
      async verifyOtp() {
        return { data: { session: null, user: null }, error: null };
      },
      async checkUsernameAvailability() {
        return { available: usernameAvailableAfter };
      },
      async resetPasswordForEmail() {
        return { error: null };
      },
      async resendVerificationEmail() {
        return { error: null };
      },
      async updateUserPassword() {
        return { error: null };
      },
      async getSupabaseSession() {
        return null;
      },
      async refreshSupabaseSession() {
        return null;
      },
      async signOutSupabase() {},
      saveSession() {},
      clearSession() {},
      async verifyBackendSession() {
        return null;
      },
      async restoreBackendSession() {
        return null;
      },
    });

  // Explicit 23505 on uq_profiles_username_lower -> clear username availability message without raw SQL
  const mgr1 = mkCustomManager(
    {
      message:
        'ERROR: duplicate key value violates unique constraint "uq_profiles_username_lower" (SQLSTATE 23505) SELECT * FROM public.profiles',
      code: '23505',
      status: 500,
    },
    true
  );
  const res1 = await mgr1.registerWithEmailPassword({
    username: 'TakenRace',
    email: 'race@7anime.example',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  assert.equal(res1.ok, false);
  if (!res1.ok) {
    assert.match(res1.error, /username is already taken/i);
    assert.doesNotMatch(res1.error, /SQLSTATE|23505|uq_profiles_username_lower|SELECT/i);
  }

  // Generic GoTrue wrapper when username actually became unavailable concurrently -> username error
  const mgr2 = mkCustomManager(
    { message: 'Database error saving new user', code: 'unexpected_failure', status: 500 },
    false
  );
  const res2 = await mgr2.registerWithEmailPassword({
    username: 'RaceLost',
    email: 'race2@7anime.example',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  assert.equal(res2.ok, false);
  if (!res2.ok) {
    assert.match(res2.error, /username is already taken/i);
  }

  // Unrelated database error when username IS available -> must NOT blame username or expose raw SQL
  const mgr3 = mkCustomManager(
    {
      message: 'Database error saving new user: relation "public.profiles" does not exist (42P01)',
      code: 'unexpected_failure',
      status: 500,
    },
    true
  );
  const res3 = await mgr3.registerWithEmailPassword({
    username: 'ValidUnused',
    email: 'valid@7anime.example',
    password: 'Password123!',
    confirmPassword: 'Password123!',
  });
  assert.equal(res3.ok, false);
  if (!res3.ok) {
    assert.doesNotMatch(res3.error, /username|taken|already in use/i);
    assert.doesNotMatch(res3.error, /42P01|public\.profiles|relation|Database error/i);
  }
});

test('13. Direct email login, signup, password recovery & updatePassword work without challenge checks while surfacing 503 unavailability cleanly', async () => {
  let activePassword = 'OldPassword123!';
  let lastRedirectTo: string | undefined;
  let resetCalls = 0;
  let simulateAuthServiceUnavailable = false;

  const mockSession = (email: string) => ({
    access_token: `jwt_${email}`,
    refresh_token: `rt_${email}`,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: 'u-recovery-1',
      email,
      email_confirmed_at: '2026-01-01T00:00:00Z',
      app_metadata: { provider: 'email' },
      user_metadata: { username: 'RecoveryHero' },
    },
  });

  const mgr = new EmailAuthManager({
    async signInWithPassword(email, password) {
      if (simulateAuthServiceUnavailable) {
        return {
          data: { session: null, user: null },
          error: {
            message: 'Authentication service is temporarily unavailable.',
            code: 'rate_limiter_unavailable',
            status: 503,
          },
        };
      }
      if (email === 'hero@7anime.example' && password === activePassword) {
        return {
          data: { session: mockSession(email), user: mockSession(email).user },
          error: null,
        };
      }
      return {
        data: { session: null, user: null },
        error: { message: 'Invalid login credentials', code: 'invalid_credentials', status: 400 },
      };
    },
    async signUp({ email }) {
      return {
        data: { session: null, user: { id: 'u-signup-new', email, email_confirmed_at: null } },
        error: null,
      };
    },
    async verifyOtp() {
      return { data: { session: null, user: null }, error: null };
    },
    async checkUsernameAvailability() {
      return { available: true };
    },
    async resetPasswordForEmail(_email, redirectTo) {
      resetCalls += 1;
      lastRedirectTo = redirectTo;
      return { error: null };
    },
    async resendVerificationEmail() {
      return { error: null };
    },
    async updateUserPassword(newPassword) {
      activePassword = newPassword;
      return { error: null };
    },
    async getSupabaseSession() {
      return null;
    },
    async refreshSupabaseSession() {
      return null;
    },
    async signOutSupabase() {},
    saveSession() {},
    clearSession() {},
    async verifyBackendSession() {
      return {
        user: mockSession('hero@7anime.example').user,
        profile: { id: 'u-recovery-1', email: 'hero@7anime.example', username: 'RecoveryHero' },
      };
    },
    async restoreBackendSession() {
      return null;
    },
  });

  // Direct email login succeeds
  const validLogin = await mgr.loginWithEmailPassword('hero@7anime.example', activePassword);
  assert.equal(validLogin.ok, true);

  // If the auth gateway returns 503 unavailability, explicit auth_unavailable error is surfaced
  simulateAuthServiceUnavailable = true;
  const unavailableLogin = await mgr.loginWithEmailPassword('hero@7anime.example', activePassword);
  assert.equal(unavailableLogin.ok, false);
  if (!unavailableLogin.ok) {
    assert.equal(unavailableLogin.code, 'auth_unavailable');
    assert.match(unavailableLogin.error, /unavailable/i);
  }
  simulateAuthServiceUnavailable = false;

  // Forgot Password works cleanly and preserves non-enumeration
  const resetKnown = await mgr.requestPasswordReset(
    'hero@7anime.example',
    'https://7anime-new.vercel.app/reset-password'
  );
  const resetUnknown = await mgr.requestPasswordReset(
    'nobody@7anime.example',
    'https://7anime-new.vercel.app/reset-password'
  );
  assert.equal(resetCalls, 2);
  assert.equal(resetKnown.ok, true);
  assert.equal(resetUnknown.ok, true);
  assert.equal(lastRedirectTo, 'https://7anime-new.vercel.app/reset-password');

  // Update password with mismatch rejected; valid confirmation updates and enables sign-in with new password
  const badConfirm = await mgr.updatePassword('NewStrongPass99!', 'Mismatch!');
  assert.equal(badConfirm.ok, false);

  const updated = await mgr.updatePassword('NewStrongPass99!', 'NewStrongPass99!');
  assert.equal(updated.ok, true);

  const oldPwAttempt = await mgr.loginWithEmailPassword(
    'hero@7anime.example',
    'OldPassword123!'
  );
  assert.equal(oldPwAttempt.ok, false);

  const newPwLogin = await mgr.loginWithEmailPassword(
    'hero@7anime.example',
    'NewStrongPass99!'
  );
  assert.equal(newPwLogin.ok, true);
});

test('14. Persistent browser session restores across browser restart for Google/Discord/Email and preserves refresh token on transient backend outage', async () => {
  let signOutCalls = 0;
  let lastVerifyStatus: number | null = 200;
  let activeAccessToken = 'expired-jwt-after-restart';
  const makeSession = (provider: 'google' | 'discord' | 'email', token: string): AuthSessionLike => ({
    access_token: token,
    refresh_token: `rt-${provider}-persistent`,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: `u-${provider}-1`,
      email: `${provider}@7anime.example`,
      email_confirmed_at: '2026-01-01T00:00:00Z',
      app_metadata: { provider },
      user_metadata: { username: `${provider}User`, email_verified: true },
    },
  });

  // 1. Google OAuth persisted session with expired JWT refreshes cleanly on reopen without logging out
  const googleMgr = new EmailAuthManager({
    async signInWithPassword() {
      return { data: { session: null, user: null }, error: null };
    },
    async signUp() {
      return { data: { session: null, user: null }, error: null };
    },
    async verifyOtp() {
      return { data: { session: null, user: null }, error: null };
    },
    async checkUsernameAvailability() {
      return { available: true };
    },
    async resetPasswordForEmail() {
      return { error: null };
    },
    async resendVerificationEmail() {
      return { error: null };
    },
    async updateUserPassword() {
      return { error: null };
    },
    hasStoredSupabaseSession: () => true,
    async getSupabaseSession() {
      return makeSession('google', activeAccessToken);
    },
    async refreshSupabaseSession() {
      activeAccessToken = 'fresh-rotated-google-jwt';
      return makeSession('google', activeAccessToken);
    },
    async signOutSupabase() {
      signOutCalls += 1;
    },
    saveSession(s) {
      activeAccessToken = s.access_token;
    },
    clearSession() {},
    getLastVerifyStatus: () => lastVerifyStatus,
    async verifyBackendSession() {
      if (activeAccessToken !== 'fresh-rotated-google-jwt') {
        lastVerifyStatus = 401;
        return null;
      }
      lastVerifyStatus = 200;
      return {
        user: makeSession('google', activeAccessToken).user,
        profile: { id: 'u-google-1', email: 'google@7anime.example', username: 'googleUser' },
      };
    },
    async restoreBackendSession() {
      return null;
    },
  });

  const restoredGoogle = await googleMgr.restoreVerifiedSession();
  assert.equal(restoredGoogle.status, 'authenticated');
  if (restoredGoogle.status === 'authenticated') {
    assert.equal(restoredGoogle.fallbackProvider, 'google');
    assert.equal(restoredGoogle.meData.user.id, 'u-google-1');
  }
  assert.equal(signOutCalls, 0);

  // 2. Transient 503 backend outage must NOT call signOutSupabase() or wipe valid refresh token
  lastVerifyStatus = 503;
  activeAccessToken = 'stale-token-during-outage';
  const outageMgr = new EmailAuthManager({
    async signInWithPassword() {
      return { data: { session: null, user: null }, error: null };
    },
    async signUp() {
      return { data: { session: null, user: null }, error: null };
    },
    async verifyOtp() {
      return { data: { session: null, user: null }, error: null };
    },
    async checkUsernameAvailability() {
      return { available: true };
    },
    async resetPasswordForEmail() {
      return { error: null };
    },
    async resendVerificationEmail() {
      return { error: null };
    },
    async updateUserPassword() {
      return { error: null };
    },
    hasStoredSupabaseSession: () => true,
    async getSupabaseSession() {
      return makeSession('discord', activeAccessToken);
    },
    async refreshSupabaseSession() {
      return null;
    },
    async signOutSupabase() {
      signOutCalls += 1;
    },
    saveSession() {},
    clearSession() {},
    getLastVerifyStatus: () => lastVerifyStatus,
    async verifyBackendSession() {
      return null;
    },
    async restoreBackendSession() {
      return null;
    },
  });

  const outageRes = await outageMgr.restoreVerifiedSession();
  assert.equal(outageRes.status, 'unauthenticated');
  assert.equal(signOutCalls, 0, 'Transient 503 must not sign out or clear Supabase localStorage session');

  // 3. Static check: apiClient never writes duplicate refresh tokens to sessionStorage & Google OAuth hydrates sb.auth.setSession
  const apiClientSrc = await fs.readFile(path.resolve(__dirname, './apiClient.ts'), 'utf8');
  const appCtxSrc = await fs.readFile(path.resolve(__dirname, '../context/AppContext.tsx'), 'utf8');
  const libraryPageSrc = await fs.readFile(path.resolve(__dirname, '../pages/LibraryPage.tsx'), 'utf8');
  assert.doesNotMatch(apiClientSrc, /sessionStorage\.setItem/);
  assert.match(apiClientSrc, /sb\.auth\.setSession\(/);
  assert.match(appCtxSrc, /sb\.auth\.setSession\(/);
  assert.match(appCtxSrc, /extractNumericAnimeId\(/);
  assert.match(appCtxSrc, /libraryError/);
  assert.match(libraryPageSrc, /resolveLibraryStatusView\(/);
  assert.match(libraryPageSrc, /libraryError/);
  assert.match(libraryPageSrc, /authInitializing/);
});

test('15. Restores near-expiry session proactively and retries once on cold-start 503 before hydrating library', async () => {
  let refreshCalls = 0;
  let verifyAttempts = 0;
  let lastVerifyStatus: number | null = 503;

  const nearExpirySession: AuthSessionLike = {
    access_token: 'expiring-soon-jwt',
    refresh_token: 'rt-long-lived',
    expires_at: Math.floor(Date.now() / 1000) + 5, // Within 30s expiry window -> triggers proactive refresh
    user: {
      id: 'u-coldstart-1',
      email: 'coldstart@7anime.example',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      app_metadata: { provider: 'email' },
    },
  };

  const mgr = new EmailAuthManager({
    async signInWithPassword() {
      return { data: { session: null, user: null }, error: null };
    },
    async signUp() {
      return { data: { session: null, user: null }, error: null };
    },
    async verifyOtp() {
      return { data: { session: null, user: null }, error: null };
    },
    async checkUsernameAvailability() {
      return { available: true };
    },
    async resetPasswordForEmail() {
      return { error: null };
    },
    async resendVerificationEmail() {
      return { error: null };
    },
    async updateUserPassword() {
      return { error: null };
    },
    hasStoredSupabaseSession: () => true,
    async getSupabaseSession() {
      return nearExpirySession;
    },
    async refreshSupabaseSession() {
      refreshCalls += 1;
      return {
        ...nearExpirySession,
        access_token: 'fresh-jwt-after-proactive-refresh',
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      };
    },
    async signOutSupabase() {},
    saveSession() {},
    clearSession() {},
    getLastVerifyStatus: () => lastVerifyStatus,
    async verifyBackendSession() {
      verifyAttempts += 1;
      if (verifyAttempts === 1) {
        lastVerifyStatus = 503;
        return null;
      }
      lastVerifyStatus = 200;
      return {
        user: nearExpirySession.user,
        profile: { id: 'u-coldstart-1', email: 'coldstart@7anime.example', username: 'ColdStartUser' },
      };
    },
    async restoreBackendSession() {
      return null;
    },
  });

  const res = await mgr.restoreVerifiedSession();
  assert.equal(refreshCalls, 1, 'Near-expiry token must refresh proactively before backend verification');
  assert.equal(verifyAttempts, 2, 'Transient 503 cold-start must retry verification cleanly');
  assert.equal(res.status, 'authenticated');
  if (res.status === 'authenticated') {
    assert.equal(res.meData.user.id, 'u-coldstart-1');
  }
});
