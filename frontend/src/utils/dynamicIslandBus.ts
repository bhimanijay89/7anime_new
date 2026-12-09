export type DynamicIslandKind = 'episode' | 'library' | 'voice' | 'info';

export interface DynamicIslandPayload {
  id?: string;
  kind: DynamicIslandKind;
  title: string;
  subtitle?: string;
  badge?: string;
  posterUrl?: string | null;
  to?: string;
  actionLabel?: string;
  durationMs?: number;
  sticky?: boolean;
}

export interface DynamicIslandEvent extends DynamicIslandPayload {
  id: string;
  createdAt: number;
}

type IslandListener = (event: DynamicIslandEvent | null) => void;

const listeners = new Set<IslandListener>();
let currentEvent: DynamicIslandEvent | null = null;
let autoDismissTimer: ReturnType<typeof setTimeout> | null = null;

function notifyAll() {
  for (const fn of listeners) {
    fn(currentEvent);
  }
}

export function subscribeDynamicIsland(listener: IslandListener): () => void {
  listeners.add(listener);
  listener(currentEvent);
  return () => {
    listeners.delete(listener);
  };
}

export function dismissDynamicIsland(id?: string): void {
  if (id && currentEvent && currentEvent.id !== id) return;
  if (autoDismissTimer) {
    clearTimeout(autoDismissTimer);
    autoDismissTimer = null;
  }
  currentEvent = null;
  notifyAll();
}

export function emitDynamicIsland(payload: DynamicIslandPayload): string {
  const id = payload.id || `island-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (autoDismissTimer) {
    clearTimeout(autoDismissTimer);
    autoDismissTimer = null;
  }

  currentEvent = {
    ...payload,
    id,
    createdAt: Date.now(),
  };
  notifyAll();

  if (!payload.sticky) {
    const duration = Math.max(1800, payload.durationMs ?? 5200);
    autoDismissTimer = setTimeout(() => {
      dismissDynamicIsland(id);
    }, duration);
  }

  return id;
}
