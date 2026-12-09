import type { Session, SupabaseClient, User } from '@supabase/supabase-js';

const metaEnv =
  (typeof import.meta !== 'undefined' &&
    (import.meta as { env?: Record<string, string | undefined> }).env) ||
  {};

const SUPABASE_URL = (
  metaEnv.VITE_SUPABASE_URL ||
  metaEnv.NEXT_PUBLIC_SUPABASE_URL ||
  'https://rlimmcvdayfekbjstyod.supabase.co'
).trim();

const SUPABASE_PUBLISHABLE_KEY = (
  metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
  metaEnv.VITE_SUPABASE_ANON_KEY ||
  metaEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  'sb_publishable_CRDGWovx6YFYpCJ3CUwyFg_RvFLX0rY'
).trim();

let clientPromise: Promise<SupabaseClient> | null = null;

/**
 * Checks whether a persisted Supabase Auth session exists in `localStorage`
 * without importing `@supabase/supabase-js` on the initial guest critical path.
 */
export function hasStoredSupabaseSession(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
        const val = localStorage.getItem(key);
        if (val && val !== 'null' && val !== '{}') {
          return true;
        }
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return false;
}

/**
 * Lazily loads and initializes the singleton Supabase Auth client on demand
 * so `@supabase/supabase-js` stays off the synchronous initial critical path.
 * Configured with PKCE flow for secure browser OAuth (Discord, etc.).
 */
export function getSupabaseClient(): Promise<SupabaseClient> {
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
        },
      })
    );
  }
  return clientPromise;
}

/**
 * Initiates OAuth login directly via Supabase Auth (`signInWithOAuth`) with PKCE protection.
 */
export async function signInWithOAuthProvider(
  provider: 'google' | 'discord',
  customRedirectTo?: string
): Promise<{
  data: { provider: string; url: string | null } | null;
  error: Error | null;
}> {
  const redirectTo =
    customRedirectTo ||
    (typeof window !== 'undefined' && window.location.origin
      ? `${window.location.origin}/`
      : 'https://www.7anime.qd.je/');

  const client = await getSupabaseClient();
  const { data, error } = await client.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      ...(provider === 'discord' ? { scopes: 'identify email' } : {}),
    },
  });

  return {
    data: data ? { provider: data.provider, url: data.url } : null,
    error: error ? new Error(error.message) : null,
  };
}

/**
 * Initiates Discord OAuth login via Supabase.
 * Redirects user to Discord authorization prompt with PKCE protection.
 */
export async function signInWithDiscord(): Promise<{
  data: { provider: string; url: string | null } | null;
  error: Error | null;
}> {
  return signInWithOAuthProvider('discord');
}

/**
 * Retrieves the currently active Supabase session.
 */
export async function getSupabaseSession(): Promise<Session | null> {
  if (!clientPromise && !hasStoredSupabaseSession()) {
    return null;
  }
  const client = await getSupabaseClient();
  const { data, error } = await client.auth.getSession();
  if (error || !data.session) {
    return null;
  }
  return data.session;
}

/**
 * Signs out from Supabase client-side session.
 */
export async function signOutSupabase(): Promise<void> {
  if (!clientPromise && !hasStoredSupabaseSession()) {
    return;
  }
  try {
    const client = await getSupabaseClient();
    await client.auth.signOut();
  } catch {}
}

export type { Session, User };
