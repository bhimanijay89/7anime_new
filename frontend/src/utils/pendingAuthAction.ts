import type { WatchStatus } from '@/src/types/user';

export type PendingAuthAction =
  | { type: 'set_status'; routeId: string; status: WatchStatus }
  | { type: 'remove_library'; routeId: string }
  | { type: 'toggle_folder'; folderId: string; routeId: string }
  | { type: 'create_folder'; name: string; initialRouteId?: string }
  | { type: 'delete_folder'; folderId: string }
  | { type: 'toggle_like'; animeId: number; routeId?: string }
  | {
      type: 'toggle_alert';
      anilistId: number;
      animeTitle: string;
      routeId: string;
      posterUrl?: string;
      enabled: boolean;
    };

const STORAGE_KEY = '7anime:pending_auth_action:v1';
const PENDING_ACTION_TTL_MS = 10 * 60 * 1000;

interface StoredPendingAction {
  action: PendingAuthAction;
  createdAt: number;
}

function getSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * Persists a single interrupted protected action across both modal email sign-in
 * and full-page OAuth redirects (Google / Discord) for up to 10 minutes.
 */
export function savePendingAuthAction(action: PendingAuthAction): void {
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    const record: StoredPendingAction = { action, createdAt: Date.now() };
    storage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore quota or storage restriction errors
  }
}

export function peekPendingAuthAction(now = Date.now()): PendingAuthAction | null {
  const storage = getSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPendingAction> | null;
    if (!parsed || !parsed.action || typeof parsed.createdAt !== 'number') {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    if (now - parsed.createdAt > PENDING_ACTION_TTL_MS) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed.action;
  } catch {
    return null;
  }
}

/**
 * Atomically reads and clears any valid pending action so it executes at most once.
 */
export function consumePendingAuthAction(now = Date.now()): PendingAuthAction | null {
  const action = peekPendingAuthAction(now);
  clearPendingAuthAction();
  return action;
}

export function clearPendingAuthAction(): void {
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}
