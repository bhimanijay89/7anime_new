import type { WatchHistoryEntry } from '../../types/user';

export const PLAYER_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type PlayerSpeed = (typeof PLAYER_SPEEDS)[number];

export interface PlayerChapterMarker {
  id: string;
  label: string;
  startSec: number;
  endSec?: number;
}

export interface BufferedRangePct {
  startPct: number;
  widthPct: number;
}

export interface PlayerShortcutDef {
  keys: string;
  action: string;
}

export const PLAYER_SHORTCUTS: readonly PlayerShortcutDef[] = [
  { keys: 'Space / K', action: 'Play or pause' },
  { keys: '← / →', action: 'Seek backward / forward 5s' },
  { keys: 'J / L', action: 'Skip backward / forward 10s' },
  { keys: '↑ / ↓', action: 'Increase / decrease volume' },
  { keys: 'M', action: 'Mute / unmute audio' },
  { keys: 'F', action: 'Toggle fullscreen' },
  { keys: 'A', action: 'Toggle ambient mode' },
  { keys: 'C', action: 'Toggle subtitles on / off' },
  { keys: '[ / ]', action: 'Slower / faster playback speed' },
  { keys: 'N / P', action: 'Next / previous episode' },
  { keys: 'Esc', action: 'Close player menus' },
] as const;

export function formatPlayerTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const whole = Math.floor(totalSeconds);
  const hours = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function clampPlaybackSpeed(raw?: number | null): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
  let closest: number = PLAYER_SPEEDS[2];
  let bestDist = Infinity;
  for (const speed of PLAYER_SPEEDS) {
    const dist = Math.abs(speed - raw);
    if (dist < bestDist) {
      bestDist = dist;
      closest = speed;
    }
  }
  return closest;
}

export function getBufferedRangesPercent(
  buffered: TimeRanges | null | undefined,
  durationSec: number
): BufferedRangePct[] {
  if (!buffered || !Number.isFinite(durationSec) || durationSec <= 0) return [];
  const ranges: BufferedRangePct[] = [];
  for (let i = 0; i < buffered.length; i++) {
    try {
      const start = Math.max(0, Math.min(durationSec, buffered.start(i)));
      const end = Math.max(start, Math.min(durationSec, buffered.end(i)));
      const widthPct = ((end - start) / durationSec) * 100;
      if (widthPct > 0.1) {
        ranges.push({
          startPct: (start / durationSec) * 100,
          widthPct,
        });
      }
    } catch {
      // Ignore transient TimeRanges read errors
    }
  }
  return ranges;
}

export function getSavedResumeSeconds(
  history: readonly WatchHistoryEntry[],
  routeId: string,
  episodeNumber: number,
  markWatchedPercent = 90
): number {
  const entry = history.find((item) => item.routeId === routeId && item.episode === episodeNumber);
  if (!entry || entry.durationSec <= 0) return 0;
  const threshold = (Math.max(50, Math.min(99, markWatchedPercent)) / 100) * entry.durationSec;
  if (entry.positionSec > 5 && entry.positionSec < threshold) {
    return Math.floor(entry.positionSec);
  }
  return 0;
}

export type PlayerMenuKind = 'quality' | 'speed' | 'audio' | 'subtitles' | 'settings' | 'advanced' | null;

/**
 * Resolves the active dropdown `onOpenChange` transition without allowing a synchronous
 * close event from the menu item press to clobber the scheduled `'advanced'` panel open.
 */
export function resolveDropdownMenuChange(params: {
  nextOpen: boolean;
  targetMenu: 'settings' | 'subtitles';
  currentMenu: PlayerMenuKind;
  isOpeningAdvanced: boolean;
}): { ignore: boolean; nextMenu: PlayerMenuKind } {
  const { nextOpen, targetMenu, currentMenu, isOpeningAdvanced } = params;
  if (!nextOpen && (isOpeningAdvanced || currentMenu === 'advanced')) {
    return { ignore: true, nextMenu: currentMenu };
  }
  return {
    ignore: false,
    nextMenu: nextOpen ? targetMenu : null,
  };
}

/**
 * Returns true when an outside `pointerdown` event should close the open player menu.
 */
export function shouldDismissPlayerMenuOnPointerDown(params: {
  target: { closest?: (selector: string) => unknown } | null;
  containerContainsTarget: boolean;
  openedAtMs: number;
  nowMs: number;
  ignoreWindowMs?: number;
}): boolean {
  const {
    target,
    containerContainsTarget,
    openedAtMs,
    nowMs,
    ignoreWindowMs = 100,
  } = params;
  if (nowMs - openedAtMs < ignoreWindowMs) return false;
  if (!target) return false;
  if (typeof target.closest === 'function') {
    if (target.closest('[data-glass-popup], .gp-invideo-settings')) {
      return false;
    }
    if (
      containerContainsTarget &&
      target.closest('.glassplayer__menu, .glassplayer__btn, .glassplayer__dock-pill')
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Portals settings UI to the active fullscreen element when fullscreen is enabled,
 * falling back to `document.body` so `.glassplayer` overflow clipping cannot clip it.
 */
export function resolveSettingsPortalRoot<T>(doc?: {
  fullscreenElement?: T | null;
  body?: T | null;
} | null): T | null {
  if (!doc) return null;
  return doc.fullscreenElement ?? doc.body ?? null;
}
