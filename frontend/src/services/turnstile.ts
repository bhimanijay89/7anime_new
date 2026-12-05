const metaEnv =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env) ||
  {};

export const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/**
 * Reads the public Cloudflare Turnstile site key (`VITE_TURNSTILE_SITE_KEY`).
 * Secret keys must NEVER be exposed via `VITE_` frontend variables.
 */
export function getTurnstileSiteKey(): string {
  const raw = metaEnv.VITE_TURNSTILE_SITE_KEY;
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Returns true when Cloudflare Turnstile is configured for frontend authentication flows.
 */
export function isTurnstileEnabled(): boolean {
  return getTurnstileSiteKey().length > 0;
}
