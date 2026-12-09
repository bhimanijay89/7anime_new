import type { AuthProvider } from '@/src/types/user';
import type { UserProfileResponse } from './apiClient';
import { apiClient } from './apiClient';
import {
  getSupabaseClient,
  getSupabaseSession,
  hasStoredSupabaseSession,
  signInWithOAuthProvider,
  signOutSupabase,
} from './supabase';

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const USERNAME_REGEX = /^[a-zA-Z0-9_]+$/;
export const OTP_LENGTH = 6;
export const OTP_REGEX = /^\d{6}$/;

export interface AuthErrorLike {
  message?: string;
  code?: string;
  status?: number;
}

export interface AuthSessionLike {
  access_token: string;
  refresh_token?: string;
  expires_at?: number;
  expires_in?: number;
  token_type?: string;
  user: {
    id: string;
    email?: string | null;
    app_metadata?: Record<string, any>;
    user_metadata?: Record<string, any>;
    created_at?: string;
    confirmed_at?: string | null;
    email_confirmed_at?: string | null;
    identities?: unknown[];
  };
}

export interface EmailAuthAdapter {
  signInWithPassword: (
    email: string,
    password: string
  ) => Promise<{
    data: { session: AuthSessionLike | null; user: AuthSessionLike['user'] | null };
    error: AuthErrorLike | null;
  }>;
  signUp: (params: {
    email: string;
    password: string;
    username: string;
    emailRedirectTo?: string;
  }) => Promise<{
    data: { session: AuthSessionLike | null; user: AuthSessionLike['user'] | null };
    error: AuthErrorLike | null;
  }>;
  verifyOtp: (params: {
    email: string;
    token: string;
    type: 'signup';
  }) => Promise<{
    data: { session: AuthSessionLike | null; user: AuthSessionLike['user'] | null };
    error: AuthErrorLike | null;
  }>;
  checkUsernameAvailability: (
    username: string
  ) => Promise<{ available: boolean; checkSkipped?: boolean }>;
  resetPasswordForEmail: (
    email: string,
    redirectTo?: string
  ) => Promise<{ error: AuthErrorLike | null }>;
  resendVerificationEmail: (
    email: string,
    emailRedirectTo?: string
  ) => Promise<{ error: AuthErrorLike | null }>;
  updateUserPassword: (
    newPassword: string
  ) => Promise<{ error: AuthErrorLike | null }>;
  getSupabaseSession: () => Promise<AuthSessionLike | null>;
  hasStoredSupabaseSession?: () => boolean;
  refreshSupabaseSession: () => Promise<AuthSessionLike | null>;
  signOutSupabase: () => Promise<void>;
  saveSession: (session: AuthSessionLike) => void;
  clearSession: () => void;
  verifyBackendSession: () => Promise<UserProfileResponse | null>;
  getLastVerifyStatus?: () => number | null;
  restoreBackendSession: () => Promise<UserProfileResponse | null>;
}

export type LoginErrorCode =
  | 'validation_error'
  | 'invalid_credentials'
  | 'email_not_confirmed'
  | 'rate_limited'
  | 'session_verification_failed'
  | 'auth_unavailable';

export type LoginResult =
  | { ok: true; session: AuthSessionLike; meData: UserProfileResponse }
  | { ok: false; code: LoginErrorCode; error: string };

export type RegisterResult =
  | {
      ok: true;
      needsEmailVerification: false;
      email: string;
      session: AuthSessionLike;
      meData: UserProfileResponse;
    }
  | { ok: false; error: string };

export type VerifyOtpErrorCode =
  | 'validation_error'
  | 'invalid_otp'
  | 'expired_otp'
  | 'rate_limited'
  | 'email_unconfirmed'
  | 'session_verification_failed'
  | 'auth_unavailable';

export type VerifyOtpResult =
  | { ok: true; session: AuthSessionLike; meData: UserProfileResponse }
  | { ok: false; code: VerifyOtpErrorCode; error: string };

export type SimpleAuthResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

export type RestoreSessionResult =
  | { status: 'authenticated'; meData: UserProfileResponse; fallbackProvider: AuthProvider }
  | { status: 'unauthenticated' };

function maskSegment(seg: string): string {
  if (!seg) return '***';
  if (seg.length === 1) return `${seg}***`;
  if (seg.length === 2) return `${seg[0]}*`;
  return `${seg[0]}${'*'.repeat(Math.min(6, seg.length - 2))}${seg[seg.length - 1]}`;
}

/**
 * Masks an email address cleanly for OTP confirmation prompts (e.g. "z****n@d****n.com").
 */
export function maskEmailAddress(rawEmail: string): string {
  const clean = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0 || atIndex === clean.length - 1) return 'your email';

  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  const dotIndex = domain.lastIndexOf('.');
  if (dotIndex <= 0) {
    return `${maskSegment(local)}@${maskSegment(domain)}`;
  }

  const domainLabel = domain.slice(0, dotIndex);
  const tld = domain.slice(dotIndex);
  return `${maskSegment(local)}@${maskSegment(domainLabel)}${tld}`;
}

export function isAuthUserEmailVerified(user: {
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  app_metadata?: Record<string, any>;
  user_metadata?: Record<string, any>;
} | null | undefined): boolean {
  if (!user) return false;
  if (user.email_confirmed_at || user.confirmed_at) {
    return true;
  }
  const provider = String(user.app_metadata?.provider || '').toLowerCase();
  return (
    (provider === 'google' || provider === 'discord') &&
    user.user_metadata?.email_verified === true
  );
}

export function validateEmailFormat(rawEmail: string): { ok: true; email: string } | { ok: false; error: string } {
  const cleanEmail = typeof rawEmail === 'string' ? rawEmail.trim() : '';
  if (!cleanEmail) {
    return { ok: false, error: 'Please enter your email address.' };
  }
  if (!EMAIL_REGEX.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  return { ok: true, email: cleanEmail };
}

export function validateLoginInput(
  rawEmail: string,
  password: string
): { ok: true; email: string; password: string } | { ok: false; error: string } {
  const emailRes = validateEmailFormat(rawEmail);
  if (!emailRes.ok) {
    return emailRes;
  }
  if (typeof password !== 'string' || password.length === 0) {
    return { ok: false, error: 'Please enter your password.' };
  }
  return { ok: true, email: emailRes.email, password };
}

export function validateSignupInput(input: {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
}):
  | { ok: true; username: string; email: string; password: string }
  | { ok: false; error: string } {
  const cleanUsername = typeof input.username === 'string' ? input.username.trim() : '';
  if (!cleanUsername || cleanUsername.length < 3) {
    return { ok: false, error: 'Username must be at least 3 characters long.' };
  }
  if (cleanUsername.length > 30) {
    return { ok: false, error: 'Username must be 30 characters or fewer.' };
  }
  if (!USERNAME_REGEX.test(cleanUsername)) {
    return { ok: false, error: 'Username may only contain letters, numbers, and underscores.' };
  }
  const emailRes = validateEmailFormat(input.email);
  if (!emailRes.ok) {
    return emailRes;
  }
  if (typeof input.password !== 'string' || input.password.length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters long.' };
  }
  if (input.password !== input.confirmPassword) {
    return { ok: false, error: 'Passwords do not match. Please verify your password confirmation.' };
  }
  return {
    ok: true,
    username: cleanUsername,
    email: emailRes.email,
    password: input.password,
  };
}

export function validateOtpInput(rawToken: string): { ok: true; token: string } | { ok: false; error: string } {
  const cleanToken = typeof rawToken === 'string' ? rawToken.replace(/\s+/g, '') : '';
  if (!OTP_REGEX.test(cleanToken)) {
    return { ok: false, error: 'Please enter the 6-digit verification code sent to your email.' };
  }
  return { ok: true, token: cleanToken };
}

export function validatePasswordUpdateInput(
  newPassword: string,
  confirmPassword: string
): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    return { ok: false, error: 'New password must be at least 8 characters long.' };
  }
  if (newPassword !== confirmPassword) {
    return { ok: false, error: 'Passwords do not match. Please verify your password confirmation.' };
  }
  return { ok: true, password: newPassword };
}

function classifySignInError(err: AuthErrorLike | null): { code: LoginErrorCode; error: string } {
  const code = (err?.code || '').toLowerCase();
  const msg = (err?.message || '').toLowerCase();

  if (code === 'email_not_confirmed' || msg.includes('email not confirmed')) {
    return {
      code: 'email_not_confirmed',
      error: 'Please verify your email address with the 6-digit code before signing in.',
    };
  }

  if (code === 'rate_limiter_unavailable' || err?.status === 503) {
    return {
      code: 'auth_unavailable',
      error: err?.message || 'Authentication protection is temporarily unavailable. Please try again shortly.',
    };
  }

  if (code === 'over_request_rate_limit' || code === 'rate_limited' || err?.status === 429 || msg.includes('rate limit')) {
    return {
      code: 'rate_limited',
      error: err?.message || 'Too many sign-in attempts. Please wait a moment and try again.',
    };
  }

  if (
    !err ||
    code === 'invalid_credentials' ||
    code === 'invalid_grant' ||
    msg.includes('invalid login credentials') ||
    msg.includes('invalid credentials') ||
    err.status === 400 ||
    err.status === 401
  ) {
    return {
      code: 'invalid_credentials',
      error:
        'Invalid email or password. If you originally signed in with Google or Discord, please use that sign-in button instead.',
    };
  }

  return {
    code: 'auth_unavailable',
    error: err?.message?.trim() || 'Unable to reach authentication service. Please check your connection and try again.',
  };
}

function classifyVerifyOtpError(err: AuthErrorLike | null): { code: VerifyOtpErrorCode; error: string } {
  const code = (err?.code || '').toLowerCase();
  const msg = (err?.message || '').toLowerCase();

  if (code === 'over_request_rate_limit' || err?.status === 429 || msg.includes('rate limit') || msg.includes('too many')) {
    return {
      code: 'rate_limited',
      error: 'Too many verification attempts. Please wait a moment and try again.',
    };
  }

  if (code === 'otp_expired' || msg.includes('expired')) {
    return {
      code: 'expired_otp',
      error: 'That verification code has expired. Please request a new 6-digit code.',
    };
  }

  if (
    !err ||
    code === 'otp_disabled' ||
    msg.includes('invalid') ||
    msg.includes('token') ||
    err.status === 400 ||
    err.status === 401 ||
    err.status === 403
  ) {
    return {
      code: 'invalid_otp',
      error: 'That verification code is invalid or has already been used. Please check your email or resend a new code.',
    };
  }

  return {
    code: 'auth_unavailable',
    error: 'Unable to verify your code right now. Please try again.',
  };
}

export function createDefaultEmailAuthAdapter(): EmailAuthAdapter {
  const buildFallbackProfileResponse = async (
    authUser: AuthSessionLike['user']
  ): Promise<UserProfileResponse | null> => {
    try {
      const client = await getSupabaseClient();
      const metaUsername =
        typeof authUser.user_metadata?.username === 'string' &&
        authUser.user_metadata.username.trim()
          ? authUser.user_metadata.username.trim()
          : undefined;
      const emailPrefix = authUser.email ? authUser.email.split('@')[0] : 'viewer';
      const fallbackUsername = metaUsername || emailPrefix;

      const { data: profRow } = await client
        .from('profiles')
        .select('id, email, username, display_name, avatar_url, bio, created_at')
        .eq('id', authUser.id)
        .maybeSingle();

      if (!profRow) {
        try {
          await client.from('profiles').upsert(
            {
              id: authUser.id,
              email: authUser.email || '',
              username: fallbackUsername,
              display_name:
                (authUser.user_metadata?.displayName as string) ||
                (authUser.user_metadata?.full_name as string) ||
                fallbackUsername,
            },
            { onConflict: 'id' }
          );
        } catch {
          // Non-blocking fallback
        }
      }

      const username = (profRow?.username as string | null) || fallbackUsername;
      const displayName =
        (profRow?.display_name as string | null) ||
        (authUser.user_metadata?.displayName as string) ||
        (authUser.user_metadata?.full_name as string) ||
        username;

      return {
        user: {
          id: authUser.id,
          email: authUser.email || '',
          createdAt: authUser.created_at || new Date().toISOString(),
          email_confirmed_at: authUser.email_confirmed_at ?? null,
          app_metadata: authUser.app_metadata,
          user_metadata: authUser.user_metadata,
        },
        profile: {
          id: authUser.id,
          email: (profRow?.email as string | null) || authUser.email || '',
          username,
          displayName,
          avatarUrl: (profRow?.avatar_url as string | null) ?? undefined,
          bio: (profRow?.bio as string | null) ?? undefined,
        },
      };
    } catch {
      return null;
    }
  };

  const upsertProfileRow = async (
    authUser: AuthSessionLike['user'],
    explicitUsername?: string
  ) => {
    try {
      const client = await getSupabaseClient();
      const baseUsername =
        explicitUsername?.trim() ||
        (typeof authUser.user_metadata?.username === 'string' &&
        authUser.user_metadata.username.trim()
          ? authUser.user_metadata.username.trim()
          : authUser.email
            ? authUser.email.split('@')[0]
            : 'viewer');
      await client.from('profiles').upsert(
        {
          id: authUser.id,
          email: authUser.email || '',
          username: baseUsername,
          display_name:
            (authUser.user_metadata?.displayName as string) ||
            (authUser.user_metadata?.full_name as string) ||
            baseUsername,
        },
        { onConflict: 'id' }
      );
    } catch {
      // Non-blocking: RLS or trigger already provisioned profile
    }
  };

  return {
    async signInWithPassword(email, password) {
      const client = await getSupabaseClient();
      const { data, error } = await client.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      const session = (data?.session as unknown as AuthSessionLike | null) ?? null;
      const user = (data?.user as unknown as AuthSessionLike['user'] | null) ?? session?.user ?? null;
      return {
        data: { session, user },
        error: error
          ? {
              message: error.message,
              code: error.code,
              status: error.status,
            }
          : null,
      };
    },
    async signUp({ email, password, username, emailRedirectTo }) {
      const client = await getSupabaseClient();
      const cleanEmail = email.trim().toLowerCase();
      const cleanUsername = username.trim();
      const { data, error } = await client.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          ...(emailRedirectTo ? { emailRedirectTo } : {}),
          data: { username: cleanUsername, displayName: cleanUsername },
        },
      });
      let session = (data?.session as unknown as AuthSessionLike | null) ?? null;
      let user =
        (data?.user as unknown as AuthSessionLike['user'] | null) ??
        (session?.user as AuthSessionLike['user'] | null) ??
        null;
      const isExistingDuplicate =
        Boolean(user) && Array.isArray(user?.identities) && user.identities.length === 0;
      if (!error && user?.id && !isExistingDuplicate && !session?.access_token) {
        const signInRes = await client.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (!signInRes.error && signInRes.data?.session?.access_token) {
          session = signInRes.data.session as unknown as AuthSessionLike;
          user =
            (signInRes.data.user as unknown as AuthSessionLike['user'] | null) ??
            session.user ??
            user;
        } else if (signInRes.error && !session) {
          return {
            data: { session: null, user },
            error: {
              message: signInRes.error.message,
              code: signInRes.error.code,
              status: signInRes.error.status,
            },
          };
        }
      }
      if (!error && session?.access_token && user?.id) {
        await upsertProfileRow(user, cleanUsername);
      }
      return {
        data: { session, user },
        error: error
          ? {
              message: error.message,
              code: error.code,
              status: error.status,
            }
          : null,
      };
    },
    async verifyOtp({ email, token, type }) {
      const client = await getSupabaseClient();
      const { data, error } = await client.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token,
        type: type || 'signup',
      });
      const session = (data?.session as unknown as AuthSessionLike | null) ?? null;
      const user = (data?.user as unknown as AuthSessionLike['user'] | null) ?? session?.user ?? null;
      if (!error && session?.access_token && user?.id) {
        await upsertProfileRow(user);
      }
      return {
        data: { session, user },
        error: error
          ? {
              message: error.message,
              code: error.code,
              status: error.status,
            }
          : null,
      };
    },
    async checkUsernameAvailability(username) {
      const backendAvail = await apiClient.checkUsernameAvailability(username);
      if (!backendAvail.checkSkipped) {
        return backendAvail;
      }
      try {
        const client = await getSupabaseClient();
        const { data, error } = await client
          .from('profiles')
          .select('id')
          .ilike('username', username.trim())
          .limit(1);
        if (error) return { available: true, checkSkipped: true };
        return { available: !Array.isArray(data) || data.length === 0 };
      } catch {
        return { available: true, checkSkipped: true };
      }
    },
    async resetPasswordForEmail(email, redirectTo) {
      const client = await getSupabaseClient();
      const { error } = await client.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        redirectTo ? { redirectTo } : undefined
      );
      return {
        error: error
          ? {
              message: error.message,
              code: error.code,
              status: error.status,
            }
          : null,
      };
    },
    async resendVerificationEmail(email, emailRedirectTo) {
      const client = await getSupabaseClient();
      const { error } = await client.auth.resend({
        type: 'signup',
        email: email.trim().toLowerCase(),
        options: emailRedirectTo ? { emailRedirectTo } : undefined,
      });
      return {
        error: error
          ? {
              message: error.message,
              code: error.code,
              status: error.status,
            }
          : null,
      };
    },
    async updateUserPassword(newPassword) {
      const client = await getSupabaseClient();
      const { error } = await client.auth.updateUser({ password: newPassword });
      return {
        error: error ? { message: error.message, code: error.code, status: error.status } : null,
      };
    },
    async getSupabaseSession() {
      const session = await getSupabaseSession();
      return (session as unknown as AuthSessionLike | null) ?? null;
    },
    hasStoredSupabaseSession: () => hasStoredSupabaseSession(),
    async refreshSupabaseSession() {
      const client = await getSupabaseClient();
      const { data, error } = await client.auth.refreshSession();
      if (error || !data.session) return null;
      return data.session as unknown as AuthSessionLike;
    },
    signOutSupabase: () => signOutSupabase(),
    saveSession: (session) => apiClient.saveSession(session),
    clearSession: () => apiClient.clearSession(),
    async verifyBackendSession() {
      const backendProfile = await apiClient.getMe();
      if (backendProfile?.user?.id) {
        return backendProfile;
      }
      const status = apiClient.getLastVerifyStatus();
      if (status === 0 || (typeof status === 'number' && status >= 500)) {
        const sbSession = (await getSupabaseSession()) as unknown as AuthSessionLike | null;
        if (sbSession?.user?.id && isAuthUserEmailVerified(sbSession.user)) {
          return buildFallbackProfileResponse(sbSession.user);
        }
      }
      return null;
    },
    getLastVerifyStatus: () => apiClient.getLastVerifyStatus(),
    restoreBackendSession: () => apiClient.restoreSession(),
  };
}

export class EmailAuthManager {
  private readonly adapter: EmailAuthAdapter;
  private inFlightOtpVerify: Promise<VerifyOtpResult> | null = null;

  constructor(adapter: EmailAuthAdapter = createDefaultEmailAuthAdapter()) {
    this.adapter = adapter;
  }

  public async loginWithEmailPassword(
    rawEmail: string,
    password: string
  ): Promise<LoginResult> {
    const validated = validateLoginInput(rawEmail, password);
    if (!validated.ok) {
      return { ok: false, code: 'validation_error', error: validated.error };
    }

    let authRes: Awaited<ReturnType<EmailAuthAdapter['signInWithPassword']>>;
    try {
      authRes = await this.adapter.signInWithPassword(
        validated.email,
        validated.password
      );
    } catch {
      this.adapter.clearSession();
      return {
        ok: false,
        code: 'auth_unavailable',
        error: 'Unable to reach the authentication service right now. Please try again.',
      };
    }

    const { data, error } = authRes;
    if (error || !data?.session?.access_token || !data?.user?.id) {
      this.adapter.clearSession();
      const classified = classifySignInError(error);
      return { ok: false, code: classified.code, error: classified.error };
    }

    if (!isAuthUserEmailVerified(data.user)) {
      this.adapter.clearSession();
      await this.adapter.signOutSupabase().catch(() => {});
      return {
        ok: false,
        code: 'email_not_confirmed',
        error: 'Please verify your email address with the 6-digit code before signing in.',
      };
    }

    this.adapter.saveSession(data.session);
    const meData = await this.adapter.verifyBackendSession().catch(() => null);
    if (!meData?.user?.id || !isAuthUserEmailVerified(meData.user)) {
      this.adapter.clearSession();
      await this.adapter.signOutSupabase().catch(() => {});
      return {
        ok: false,
        code: 'session_verification_failed',
        error: 'Could not verify your session with the server. Please try signing in again.',
      };
    }

    return {
      ok: true,
      session: data.session,
      meData,
    };
  }

  public async registerWithEmailPassword(input: {
    username: string;
    email: string;
    password: string;
    confirmPassword: string;
    emailRedirectTo?: string;
  }): Promise<RegisterResult> {
    const validated = validateSignupInput(input);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }

    const availability = await this.adapter.checkUsernameAvailability(validated.username).catch(() => ({
      available: true,
      checkSkipped: true,
    }));
    if (!availability.available) {
      return {
        ok: false,
        error: 'This username is already taken. Please choose a different username.',
      };
    }

    let signUpRes: Awaited<ReturnType<EmailAuthAdapter['signUp']>>;
    try {
      signUpRes = await this.adapter.signUp({
        email: validated.email,
        password: validated.password,
        username: validated.username,
        emailRedirectTo: input.emailRedirectTo,
      });
    } catch {
      return { ok: false, error: 'Unable to reach the authentication service right now. Please try again.' };
    }

    const { data, error } = signUpRes;
    if (error) {
      const code = (error.code || '').toLowerCase();
      const msg = (error.message || '').toLowerCase();
      if (
        code === 'user_already_exists' ||
        code === 'email_exists' ||
        msg.includes('already registered')
      ) {
        return {
          ok: false,
          error: 'Email already registered — try signing in or resetting your password.',
        };
      }
      if (
        code === 'over_email_send_rate_limit' ||
        code === 'over_request_rate_limit' ||
        error.status === 429 ||
        msg.includes('rate limit')
      ) {
        return { ok: false, error: error.message?.trim() || 'Email rate limit exceeded — please wait a moment and try again.' };
      }

      // Specific username unique-index/constraint collisions (23505 on uq_profiles_username_lower)
      const isExplicitUsernameCollision =
        code === 'username_taken' ||
        msg.includes('uq_profiles_username_lower') ||
        msg.includes('profiles_username_key') ||
        ((code === '23505' || msg.includes('23505')) &&
          (msg.includes('username') || msg.includes('profiles'))) ||
        (msg.includes('duplicate key') && msg.includes('username'));

      if (isExplicitUsernameCollision) {
        return {
          ok: false,
          error: 'This username is already taken. Please choose a different username.',
        };
      }

      // If GoTrue wrapped a trigger failure generically, re-check availability before attributing to username
      if (msg.includes('database error saving new user') || code === 'unexpected_failure') {
        const postCheck = await this.adapter
          .checkUsernameAvailability(validated.username)
          .catch(() => ({ available: true, checkSkipped: true }));
        if (!postCheck.available) {
          return {
            ok: false,
            error: 'This username is already taken. Please choose a different username.',
          };
        }
        return {
          ok: false,
          error: 'Account creation failed during profile setup. Please contact support or try again shortly.',
        };
      }

      if (code === 'weak_password' || msg.includes('password should be') || msg.includes('at least 8')) {
        return {
          ok: false,
          error: 'Password must be at least 8 characters long.',
        };
      }
      if (code === 'email_address_invalid' || msg.includes('invalid email')) {
        return {
          ok: false,
          error: 'Please enter a valid email address.',
        };
      }

      const rawMsg = error.message?.trim() || '';
      const leaksSqlInternals = /42p01|public\.profiles|\brelation\b|database error/i.test(rawMsg);
      return {
        ok: false,
        error:
          rawMsg && !leaksSqlInternals
            ? rawMsg
            : 'Registration failed. Please verify your details and try again.',
      };
    }

    // Supabase returns an empty identities array without throwing when an email already exists
    if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return {
        ok: false,
        error: 'Email already registered — try signing in or resetting your password.',
      };
    }

    let activeSession = data?.session ?? null;
    let activeUser = data?.user ?? activeSession?.user ?? null;

    if (!activeSession?.access_token && activeUser?.id) {
      let autoSignInRes: Awaited<ReturnType<EmailAuthAdapter['signInWithPassword']>>;
      try {
        autoSignInRes = await this.adapter.signInWithPassword(
          validated.email,
          validated.password
        );
      } catch {
        this.adapter.clearSession();
        return {
          ok: false,
          error: 'Account created, but automatic sign-in failed. Please try signing in.',
        };
      }

      if (
        autoSignInRes.error ||
        !autoSignInRes.data?.session?.access_token ||
        !autoSignInRes.data?.user?.id
      ) {
        this.adapter.clearSession();
        const classified = classifySignInError(autoSignInRes.error);
        return {
          ok: false,
          error:
            autoSignInRes.error?.message?.trim() ||
            classified.error ||
            'Account created, but automatic sign-in failed. Please try signing in.',
        };
      }

      activeSession = autoSignInRes.data.session;
      activeUser = autoSignInRes.data.user;
    }

    if (activeSession?.access_token && activeUser?.id) {
      this.adapter.saveSession(activeSession);
      const verifiedMe = await this.adapter.verifyBackendSession().catch(() => null);
      const meData: UserProfileResponse = verifiedMe?.user?.id
        ? verifiedMe
        : {
            user: {
              id: activeUser.id,
              email: activeUser.email || validated.email,
              createdAt: activeUser.created_at || new Date().toISOString(),
              email_confirmed_at:
                activeUser.email_confirmed_at ??
                activeUser.confirmed_at ??
                new Date().toISOString(),
              app_metadata: activeUser.app_metadata ?? { provider: 'email' },
              user_metadata: {
                ...(activeUser.user_metadata ?? {}),
                username: validated.username,
                displayName: validated.username,
              },
            },
            profile: {
              id: activeUser.id,
              email: activeUser.email || validated.email,
              username: validated.username,
              displayName: validated.username,
            },
          };
      return {
        ok: true,
        needsEmailVerification: false,
        email: validated.email,
        session: activeSession,
        meData,
      };
    }

    this.adapter.clearSession();
    return {
      ok: false,
      error: 'Account creation did not establish an active session. Please try signing in.',
    };
  }

  public async verifySignupOtp(rawEmail: string, rawOtp: string): Promise<VerifyOtpResult> {
    if (this.inFlightOtpVerify) {
      return this.inFlightOtpVerify;
    }

    const run = async (): Promise<VerifyOtpResult> => {
      const emailRes = validateEmailFormat(rawEmail);
      if (!emailRes.ok) {
        return { ok: false, code: 'validation_error', error: emailRes.error };
      }
      const otpRes = validateOtpInput(rawOtp);
      if (!otpRes.ok) {
        return { ok: false, code: 'validation_error', error: otpRes.error };
      }

      let verifyRes: Awaited<ReturnType<EmailAuthAdapter['verifyOtp']>>;
      try {
        verifyRes = await this.adapter.verifyOtp({
          email: emailRes.email,
          token: otpRes.token,
          type: 'signup',
        });
      } catch {
        this.adapter.clearSession();
        return {
          ok: false,
          code: 'auth_unavailable',
          error: 'Unable to reach the verification service right now. Please try again.',
        };
      }

      const { data, error } = verifyRes;
      if (error || !data?.session?.access_token || !data?.user?.id) {
        this.adapter.clearSession();
        const classified = classifyVerifyOtpError(error);
        return { ok: false, code: classified.code, error: classified.error };
      }

      if (!isAuthUserEmailVerified(data.user)) {
        this.adapter.clearSession();
        await this.adapter.signOutSupabase().catch(() => {});
        return {
          ok: false,
          code: 'email_unconfirmed',
          error: 'Your email verification status could not be confirmed. Please try again.',
        };
      }

      this.adapter.saveSession(data.session);
      const meData = await this.adapter.verifyBackendSession().catch(() => null);
      if (!meData?.user?.id || !isAuthUserEmailVerified(meData.user)) {
        this.adapter.clearSession();
        await this.adapter.signOutSupabase().catch(() => {});
        return {
          ok: false,
          code: 'session_verification_failed',
          error: 'Email verified, but session validation with the server failed. Please try signing in.',
        };
      }

      return {
        ok: true,
        session: data.session,
        meData,
      };
    };

    this.inFlightOtpVerify = run();
    try {
      return await this.inFlightOtpVerify;
    } finally {
      this.inFlightOtpVerify = null;
    }
  }

  public async requestPasswordReset(
    rawEmail: string,
    redirectTo?: string
  ): Promise<SimpleAuthResult> {
    const validated = validateEmailFormat(rawEmail);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }

    try {
      const { error } = await this.adapter.resetPasswordForEmail(
        validated.email,
        redirectTo
      );
      if (error) {
        const code = (error.code || '').toLowerCase();
        if (error.status === 429 || code.includes('rate_limit') || code === 'over_email_send_rate_limit') {
          return { ok: false, error: 'Too many password reset requests. Please wait a moment and try again.' };
        }
        return {
          ok: false,
          error: error.message?.trim() || 'Unable to send password reset instructions right now.',
        };
      }
    } catch (err: unknown) {
      return {
        ok: false,
        error:
          err instanceof Error && err.message
            ? err.message
            : 'Unable to send password reset instructions right now. Please try again.',
      };
    }

    return {
      ok: true,
      message: `If an account is associated with ${validated.email}, password reset instructions have been sent.`,
    };
  }

  public async signInWithOAuth(
    provider: 'google' | 'discord',
    redirectTo?: string
  ): Promise<{ ok: true; url: string | null } | { ok: false; error: string }> {
    try {
      const { data, error } = await signInWithOAuthProvider(provider, redirectTo);
      if (error) {
        return { ok: false, error: error.message || `Failed to initiate ${provider} sign-in.` };
      }
      return { ok: true, url: data?.url ?? null };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : `Failed to initiate ${provider} sign-in.`,
      };
    }
  }

  public async resendSignupVerification(
    rawEmail: string,
    emailRedirectTo?: string
  ): Promise<SimpleAuthResult> {
    const validated = validateEmailFormat(rawEmail);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }

    try {
      const { error } = await this.adapter.resendVerificationEmail(
        validated.email,
        emailRedirectTo
      );
      if (error) {
        const code = (error.code || '').toLowerCase();
        const msg = (error.message || '').toLowerCase();
        if (
          error.status === 429 ||
          code.includes('rate_limit') ||
          msg.includes('security purposes') ||
          msg.includes('rate limit')
        ) {
          return { ok: false, error: 'Please wait a moment before requesting another verification code.' };
        }
        return { ok: false, error: 'Could not resend verification code right now. Please try again shortly.' };
      }
    } catch {
      return { ok: false, error: 'Unable to resend verification code right now.' };
    }

    return {
      ok: true,
      message: `A new 6-digit verification code has been sent to ${maskEmailAddress(validated.email)}.`,
    };
  }

  public async updatePassword(newPassword: string, confirmPassword: string): Promise<SimpleAuthResult> {
    const validated = validatePasswordUpdateInput(newPassword, confirmPassword);
    if (!validated.ok) {
      return { ok: false, error: validated.error };
    }

    try {
      const { error } = await this.adapter.updateUserPassword(validated.password);
      if (error) {
        return { ok: false, error: error.message || 'Could not update your password.' };
      }
      return { ok: true, message: 'Your password has been updated successfully.' };
    } catch {
      return { ok: false, error: 'Unable to update your password right now.' };
    }
  }

  public async restoreVerifiedSession(): Promise<RestoreSessionResult> {
    const hasLocalSupaSession = this.adapter.hasStoredSupabaseSession
      ? this.adapter.hasStoredSupabaseSession()
      : false;

    if (hasLocalSupaSession) {
      const supaSession = await this.adapter.getSupabaseSession().catch(() => null);
      if (supaSession?.access_token) {
        if (!isAuthUserEmailVerified(supaSession.user)) {
          this.adapter.clearSession();
          await this.adapter.signOutSupabase().catch(() => {});
          return { status: 'unauthenticated' };
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const expiresAt = typeof supaSession.expires_at === 'number' ? supaSession.expires_at : null;
        let activeSession = supaSession;
        if (expiresAt !== null && expiresAt <= nowSec + 30) {
          const proactiveRefresh = await this.adapter.refreshSupabaseSession().catch(() => null);
          if (proactiveRefresh?.access_token && isAuthUserEmailVerified(proactiveRefresh.user)) {
            activeSession = proactiveRefresh;
          }
        }

        this.adapter.saveSession(activeSession);
        let verified = await this.adapter.verifyBackendSession().catch(() => null);
        let verifyStatus = this.adapter.getLastVerifyStatus?.();
        if (!verified && (verifyStatus === 0 || (typeof verifyStatus === 'number' && verifyStatus >= 500))) {
          // Retry once cleanly for cold-start / transient backend wake-up delays
          await new Promise((r) => setTimeout(r, 350));
          verified = await this.adapter.verifyBackendSession().catch(() => null);
          verifyStatus = this.adapter.getLastVerifyStatus?.();
        }
        if (verified?.user?.id && isAuthUserEmailVerified(verified.user)) {
          const provider = (verified.user.app_metadata?.provider as AuthProvider) || 'email';
          return { status: 'authenticated', meData: verified, fallbackProvider: provider };
        }

        const refreshed = await this.adapter.refreshSupabaseSession().catch(() => null);
        if (refreshed?.access_token && isAuthUserEmailVerified(refreshed.user)) {
          this.adapter.saveSession(refreshed);
          const refreshedMe = await this.adapter.verifyBackendSession().catch(() => null);
          if (refreshedMe?.user?.id && isAuthUserEmailVerified(refreshedMe.user)) {
            const provider = (refreshedMe.user.app_metadata?.provider as AuthProvider) || 'email';
            return { status: 'authenticated', meData: refreshedMe, fallbackProvider: provider };
          }
          const retryStatus = this.adapter.getLastVerifyStatus?.();
          if (retryStatus !== undefined && retryStatus !== null && retryStatus !== 401 && retryStatus !== 403) {
            return { status: 'unauthenticated' };
          }
        } else if (verifyStatus !== undefined && verifyStatus !== null && verifyStatus !== 401 && verifyStatus !== 403) {
          // Transient backend/network unavailability: preserve persisted Supabase session in localStorage
          return { status: 'unauthenticated' };
        }

        this.adapter.clearSession();
        await this.adapter.signOutSupabase().catch(() => {});
        return { status: 'unauthenticated' };
      }
    }

    const restored = await this.adapter.restoreBackendSession().catch(() => null);
    if (restored?.user?.id && isAuthUserEmailVerified(restored.user)) {
      const provider = (restored.user.app_metadata?.provider as AuthProvider) || 'email';
      return { status: 'authenticated', meData: restored, fallbackProvider: provider };
    }

    const supaSession = await this.adapter.getSupabaseSession().catch(() => null);
    if (!supaSession?.access_token) {
      this.adapter.clearSession();
      return { status: 'unauthenticated' };
    }

    if (!isAuthUserEmailVerified(supaSession.user)) {
      this.adapter.clearSession();
      await this.adapter.signOutSupabase().catch(() => {});
      return { status: 'unauthenticated' };
    }

    this.adapter.saveSession(supaSession);
    const verified = await this.adapter.verifyBackendSession().catch(() => null);
    if (verified?.user?.id && isAuthUserEmailVerified(verified.user)) {
      const provider = (verified.user.app_metadata?.provider as AuthProvider) || 'email';
      return { status: 'authenticated', meData: verified, fallbackProvider: provider };
    }

    const refreshed = await this.adapter.refreshSupabaseSession().catch(() => null);
    if (refreshed?.access_token && isAuthUserEmailVerified(refreshed.user)) {
      this.adapter.saveSession(refreshed);
      const refreshedMe = await this.adapter.verifyBackendSession().catch(() => null);
      if (refreshedMe?.user?.id && isAuthUserEmailVerified(refreshedMe.user)) {
        const provider = (refreshedMe.user.app_metadata?.provider as AuthProvider) || 'email';
        return { status: 'authenticated', meData: refreshedMe, fallbackProvider: provider };
      }
    }

    this.adapter.clearSession();
    await this.adapter.signOutSupabase().catch(() => {});
    return { status: 'unauthenticated' };
  }
}

export const emailAuth = new EmailAuthManager();
