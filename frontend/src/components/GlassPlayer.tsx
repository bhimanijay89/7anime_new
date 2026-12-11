import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { AnimeTitle, EpisodeItem } from '@/src/types/anime';
import { useApp } from '@/src/context/AppContext';
import { useIsMobile } from '@/src/hooks/useMediaQuery';
import { discordPresenceService } from '@/src/services/discordPresenceService';
import { discordPresenceCoordinator } from '@/src/services/discordPresenceCoordinator';
import {
  SERVER_DESCRIPTORS,
  parseEmbedProgressMessage,
  type PlayerServerId,
  type ResolvedEmbedResult,
} from '@/src/services/player';
import {
  DEFAULT_AMBIENT_SETTINGS,
  isAmbientActiveForLayout,
} from '@/src/services/player/ambientSettings';
import { useLiveAmbient } from '@/src/hooks/useLiveAmbient';
import type {
  AudioTrackState,
  HlsPlaybackControllerHandle,
  QualityState,
  SubtitleTrackOption,
} from '@/src/services/player/hls';
import { EmbedFrame } from './EmbedFrame';
import { RichText } from './RichText';
import { resolveSubtitleStyles } from './SubtitleSettingsControls';
import {
  clampPlaybackSpeed,
  getBufferedRangesPercent,
  getSavedResumeSeconds,
  PLAYER_SPEEDS,
  shouldDismissPlayerMenuOnPointerDown,
  type BufferedRangePct,
} from './player/playerUtils';
import { PlayerErrorState } from './player/PlayerErrorState';
import { PlayerOverlayControls, type InVideoMenuId } from './player/PlayerOverlayControls';
import type { PlayerSettingsCategory } from './player/PlayerSettingsPanel';
import { getDisplayTitle } from '@/src/data/catalogHelpers';
import { useAnimeClearLogo } from '@/src/utils/logoCache';
import { buildBannerFallbackChain } from '@/src/utils/optimizeImage';
import { toPlainText } from '@/src/utils/contentSanitizer';

interface GlassPlayerProps {
  anime: AnimeTitle;
  episode: EpisodeItem;
  audioMode: 'sub' | 'dub';
  onToggleAudioMode?: (next: 'sub' | 'dub') => void;
  server: PlayerServerId;
  resolvedEmbed: ResolvedEmbedResult;
  onRetryResolve?: () => void;
  onSelectServer?: (next: PlayerServerId) => void;
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  hasPrev: boolean;
  hasNext: boolean;
  onQualityStateChange?: (state: QualityState | null) => void;
  onRegisterQualitySelector?: (selector: (index: number) => void) => void;
  onOpenSettings?: (initialTab?: 'quality' | 'ambient' | 'subtitles' | 'playback') => void;
}

const IFRAME_LOAD_TIMEOUT_MS = 24000;
const CONTROLS_IDLE_MS = 2000;

export const GlassPlayer: React.FC<GlassPlayerProps> = ({
  anime,
  episode,
  audioMode,
  onToggleAudioMode,
  server,
  resolvedEmbed,
  onRetryResolve,
  onSelectServer,
  onPrevEpisode,
  onNextEpisode,
  hasPrev,
  hasNext,
  onQualityStateChange,
  onRegisterQualitySelector,
}) => {
  const {
    library,
    contentPrefs,
    playerPrefs,
    setPlayerPrefs,
    captionPrefs,
    logWatchProgress,
  } = useApp();
  const isMobile = useIsMobile();

  const shellRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const hlsControllerRef = useRef<HlsPlaybackControllerHandle | null>(null);

  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  const [videoAspectRatio, setVideoAspectRatio] = useState<string>('16 / 9');
  const [activeSubtitleCues, setActiveSubtitleCues] = useState<string[]>([]);
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrackOption[]>([]);
  const [selectedSubtitleTrack, setSelectedSubtitleTrack] = useState<number>(-1);
  const selectedSubtitleRef = useRef<number>(-1);

  const [resumePositionSec, setResumePositionSec] = useState<number>(() =>
    getSavedResumeSeconds(library.history, anime.routeId, episode.number, playerPrefs.markWatchedPercent)
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [iframeError, setIframeError] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [streamErrorReason, setStreamErrorReason] = useState<string | null>(null);

  // Playback media states
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasStartedPlayback, setHasStartedPlayback] = useState(false);
  const [hasDecodedFrame, setHasDecodedFrame] = useState(false);
  const [debouncedPaused, setDebouncedPaused] = useState(false);
  const [hasEnded, setHasEnded] = useState(false);
  const [cinematicLogoError, setCinematicLogoError] = useState(false);
  const [cinematicArtIdx, setCinematicArtIdx] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(episode.durationSec || 0);
  const [bufferedRanges, setBufferedRanges] = useState<BufferedRangePct[]>([]);
  const [volume, setVolume] = useState<number>(() =>
    typeof playerPrefs.volume === 'number' ? Math.max(0, Math.min(1, playerPrefs.volume)) : 1
  );
  const [muted, setMuted] = useState<boolean>(() => Boolean(playerPrefs.muted));
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() =>
    clampPlaybackSpeed(playerPrefs.playbackSpeed)
  );

  // Track & Menu state
  const [qualityState, setQualityState] = useState<QualityState | null>(null);
  const [audioState, setAudioState] = useState<AudioTrackState>({ tracks: [], selectedTrack: -1 });
  const [reloadKey, setReloadKey] = useState(0);
  const [osd, setOsd] = useState<string | null>(null);
  const [centerBurst, setCenterBurst] = useState<'play' | 'pause' | null>(null);

  // UI visibility & active menus (all anchored inside video container)
  const [controlsVisible, setControlsVisible] = useState(true);
  const [openMenu, setOpenMenu] = useState<InVideoMenuId>(null);
  const [settingsCategory, setSettingsCategory] = useState<PlayerSettingsCategory>('overview');

  const controlsVisibleRef = useRef(true);
  const isPlayingRef = useRef(false);
  const openMenuRef = useRef<InVideoMenuId>(null);
  const menuOpenedAtRef = useRef<number>(0);
  const activePointerDownRef = useRef(false);
  const touchRevealOnlyClickRef = useRef(false);
  const keyboardFocusRef = useRef(false);
  const lastPointerTypeRef = useRef<string>('mouse');

  const handleSetOpenMenu = useCallback((next: InVideoMenuId) => {
    if (next !== null) {
      menuOpenedAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    setOpenMenu(next);
  }, []);

  const idleTimerRef = useRef<number | null>(null);
  const osdTimerRef = useRef<number | null>(null);
  const burstTimerRef = useRef<number | null>(null);
  const lastLoggedRef = useRef<{ sec: number; at: number }>({ sec: -1, at: 0 });
  const hasStartedPresenceRef = useRef(false);
  const presenceSessionRef = useRef<{
    key: string;
    startTimestamp: number;
    lastPosSec: number;
    isPaused: boolean;
  }>({ key: '', startTimestamp: 0, lastPosSec: 0, isPaused: false });

  const historyRef = useRef(library.history);
  useEffect(() => {
    historyRef.current = library.history;
  }, [library.history]);

  const presenceArtworkUrl = useMemo(() => {
    const candidates = [anime.poster, anime.cover, anime.banner];
    for (const raw of candidates) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (trimmed.startsWith('https://') && trimmed.length <= 256) {
        return trimmed;
      }
    }
    return undefined;
  }, [anime.poster, anime.cover, anime.banner]);

  const activeEmbedKey = useMemo(
    () => `${resolvedEmbed.serverId}::${resolvedEmbed.embedUrl ?? 'none'}::${reloadKey}`,
    [resolvedEmbed.serverId, resolvedEmbed.embedUrl, reloadKey]
  );
  const activeEmbedKeyRef = useRef(activeEmbedKey);
  useEffect(() => {
    activeEmbedKeyRef.current = activeEmbedKey;
  }, [activeEmbedKey]);

  const flashOsd = useCallback(
    (label: string) => {
      if (osdTimerRef.current !== null) {
        window.clearTimeout(osdTimerRef.current);
      }
      setOsd(label);
      osdTimerRef.current = window.setTimeout(() => {
        setOsd(null);
        osdTimerRef.current = null;
      }, Math.max(600, playerPrefs.toastDurationSec * 1000));
    },
    [playerPrefs.toastDurationSec]
  );

  const triggerCenterBurst = useCallback((kind: 'play' | 'pause') => {
    if (burstTimerRef.current !== null) {
      window.clearTimeout(burstTimerRef.current);
    }
    setCenterBurst(kind);
    burstTimerRef.current = window.setTimeout(() => {
      setCenterBurst(null);
      burstTimerRef.current = null;
    }, 480);
  }, []);

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearIdleTimer();
      if (osdTimerRef.current !== null) window.clearTimeout(osdTimerRef.current);
      if (burstTimerRef.current !== null) window.clearTimeout(burstTimerRef.current);
    };
  }, [clearIdleTimer]);

  const canAutoHideControls = useCallback(() => {
    if (!isPlayingRef.current) return false;
    if (openMenuRef.current !== null) return false;
    if (activePointerDownRef.current) return false;
    if (keyboardFocusRef.current) return false;
    return true;
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearIdleTimer();
    if (!canAutoHideControls()) return;
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null;
      if (!canAutoHideControls()) return;
      if (controlsVisibleRef.current) {
        controlsVisibleRef.current = false;
        setControlsVisible(false);
      }
    }, CONTROLS_IDLE_MS);
  }, [canAutoHideControls, clearIdleTimer]);

  // Reveal overlay immediately without extra re-renders if already visible, and reset 2s timer
  const bumpControlsActivity = useCallback(() => {
    if (!controlsVisibleRef.current) {
      controlsVisibleRef.current = true;
      setControlsVisible(true);
    }
    scheduleAutoHide();
  }, [scheduleAutoHide]);

  // Keep controls locked open while paused or any menu/settings panel is open;
  // resume the 2-second auto-hide countdown when playback resumes or menus close.
  useEffect(() => {
    isPlayingRef.current = isPlaying;
    openMenuRef.current = openMenu;

    if (!isPlaying || openMenu !== null) {
      clearIdleTimer();
      if (!controlsVisibleRef.current) {
        controlsVisibleRef.current = true;
        setControlsVisible(true);
      }
      return;
    }

    bumpControlsActivity();
    return () => {
      clearIdleTimer();
    };
  }, [isPlaying, openMenu, bumpControlsActivity, clearIdleTimer]);

  // Ensure held pointer drags (scrubber / volume slider) and touch taps always clear on global release
  useEffect(() => {
    const handlePointerRelease = () => {
      if (!activePointerDownRef.current) return;
      activePointerDownRef.current = false;
      bumpControlsActivity();
    };
    window.addEventListener('pointerup', handlePointerRelease);
    window.addEventListener('pointercancel', handlePointerRelease);
    window.addEventListener('touchend', handlePointerRelease);
    window.addEventListener('touchcancel', handlePointerRelease);
    return () => {
      window.removeEventListener('pointerup', handlePointerRelease);
      window.removeEventListener('pointercancel', handlePointerRelease);
      window.removeEventListener('touchend', handlePointerRelease);
      window.removeEventListener('touchcancel', handlePointerRelease);
    };
  }, [bumpControlsActivity]);

  // Close open in-video menu on outside pointerdown
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      const el = target instanceof Element ? target : null;
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const containerContainsTarget = Boolean(containerRef.current && containerRef.current.contains(target));
      if (
        shouldDismissPlayerMenuOnPointerDown({
          target: el,
          containerContainsTarget,
          openedAtMs: menuOpenedAtRef.current,
          nowMs,
        })
      ) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [openMenu]);

  useEffect(() => {
    onRegisterQualitySelector?.((idx: number) => {
      hlsControllerRef.current?.selectQuality(idx);
    });
  }, [onRegisterQualitySelector]);

  // Compute saved watch resume position cleanly once when anime/episode switches
  useEffect(() => {
    const saved = getSavedResumeSeconds(
      historyRef.current,
      anime.routeId,
      episode.number,
      playerPrefs.markWatchedPercent
    );
    setResumePositionSec(saved);
    setCurrentTime(saved);
    setHasEnded(false);
    setHasStartedPlayback(false);
  }, [anime.routeId, episode.number, playerPrefs.markWatchedPercent]);

  // Reset lifecycle state whenever source/server/reload changes
  useEffect(() => {
    setIframeLoaded(false);
    setIframeError(false);
    setTimedOut(false);
    setProviderError(null);
    setStreamErrorReason(null);
    setQualityState(null);
    setAudioState({ tracks: [], selectedTrack: -1 });
    onQualityStateChange?.(null);
    setIsPlaying(false);
    setIsBuffering(false);
    setHasStartedPlayback(false);
    setHasDecodedFrame(false);
    setBufferedRanges([]);
  }, [activeEmbedKey, onQualityStateChange]);

  useEffect(() => {
    setCinematicArtIdx(0);
  }, [anime.routeId, episode.number]);

  // Stream readiness timeout
  useEffect(() => {
    if (!resolvedEmbed.ok || iframeLoaded || iframeError || providerError) return;
    const timer = window.setTimeout(() => setTimedOut(true), IFRAME_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [resolvedEmbed.ok, activeEmbedKey, iframeLoaded, iframeError, providerError]);

  // PostMessage progress fallback for embed frames if ever present
  useEffect(() => {
    const expectedAnilist = resolvedEmbed.resolvedIdentifiers.anilistId;
    const handleMessage = (event: MessageEvent) => {
      if (event.data && typeof event.data === 'object') {
        const record = event.data as Record<string, unknown>;
        if (
          record.source === 'animetvplus-embed' &&
          (!expectedAnilist || Number(record.anilistId) === expectedAnilist)
        ) {
          if (record.type === 'ready') {
            setIframeLoaded(true);
            setTimedOut(false);
            setProviderError(null);
          } else if (record.type === 'error') {
            setIframeLoaded(true);
            setTimedOut(false);
            setProviderError("This episode isn't available right now. Please try again in a little while.");
          }
          return;
        }
      }

      if (!resolvedEmbed.capabilities.progressPostMessage) return;
      const progress = parseEmbedProgressMessage(event);
      if (!progress) return;

      setIframeLoaded(true);
      setTimedOut(false);

      const dur = progress.durationSeconds > 0 ? progress.durationSeconds : episode.durationSec || 1440;
      const pos = Math.max(0, Math.min(dur, progress.progressSeconds));
      const now = Date.now();
      const shouldPersist =
        progress.completed ||
        progress.isPaused ||
        now - lastLoggedRef.current.at >= 10000 ||
        Math.abs(pos - lastLoggedRef.current.sec) >= 15;

      if (shouldPersist) {
        lastLoggedRef.current = { sec: pos, at: now };
        logWatchProgress(anime.routeId, episode.number, pos, dur, audioMode);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    anime.routeId,
    audioMode,
    episode.durationSec,
    episode.number,
    logWatchProgress,
    resolvedEmbed.capabilities.progressPostMessage,
    resolvedEmbed.resolvedIdentifiers.anilistId,
  ]);

  // Discord Rich Presence lifecycle on readiness/error
  useEffect(() => {
    const blocking = !resolvedEmbed.ok || iframeError || timedOut || Boolean(providerError);
    if (blocking) {
      if (hasStartedPresenceRef.current) {
        hasStartedPresenceRef.current = false;
        discordPresenceService.clearActivity();
        discordPresenceCoordinator.releaseLeadership();
      }
      return;
    }

    if (iframeLoaded) {
      const sessionKey = `${anime.routeId}::${episode.number}`;
      const existing = presenceSessionRef.current;
      const initialPos = Math.max(0, lastLoggedRef.current.sec);
      const startTs =
        existing.key === sessionKey && existing.startTimestamp > 0
          ? existing.startTimestamp
          : Date.now() - Math.floor(initialPos * 1000);

      presenceSessionRef.current = {
        key: sessionKey,
        startTimestamp: startTs,
        lastPosSec: initialPos,
        isPaused: false,
      };

      hasStartedPresenceRef.current = true;
      discordPresenceCoordinator.claimLeadership(anime.routeId);
      discordPresenceService.updatePlayback({
        animeTitle: anime.title,
        routeId: anime.routeId,
        episodeNumber: episode.number,
        seasonNumber: episode.season || 1,
        isPlaying: true,
        currentTimeSec: Math.floor(initialPos),
        durationSec: episode.durationSec || 1440,
        startTimestamp: startTs,
        artworkUrl: presenceArtworkUrl,
        serverLabel: SERVER_DESCRIPTORS[resolvedEmbed.serverId].label,
      });
    }
  }, [
    iframeLoaded,
    resolvedEmbed.ok,
    resolvedEmbed.serverId,
    iframeError,
    timedOut,
    providerError,
    anime.title,
    anime.routeId,
    episode.number,
    episode.season,
    episode.durationSec,
    presenceArtworkUrl,
  ]);

  // Apply persisted volume, mute, & speed when HTMLVideoElement attaches
  useEffect(() => {
    if (!videoElement) return;
    videoElement.volume = volume;
    videoElement.muted = muted;
    videoElement.playbackRate = playbackSpeed;
  }, [videoElement, volume, muted, playbackSpeed]);

  // Sync HTMLVideoElement playback, time, buffered ranges, Rich Presence, & autoplayNext
  useEffect(() => {
    if (!videoElement || !resolvedEmbed.ok) return;

    const refreshBuffer = (dur: number) => {
      setBufferedRanges(getBufferedRangesPercent(videoElement.buffered, dur));
    };

    const syncProgress = (forcePersist = false, completed = false) => {
      const rawDur =
        Number.isFinite(videoElement.duration) && videoElement.duration > 0
          ? videoElement.duration
          : episode.durationSec || 1440;
      const pos = Math.max(0, Math.min(rawDur, videoElement.currentTime || 0));
      setCurrentTime(pos);
      setDuration(rawDur);
      refreshBuffer(rawDur);

      const now = Date.now();
      const isPausedNow = Boolean(videoElement.paused || completed);
      const shouldPersist =
        forcePersist ||
        completed ||
        now - lastLoggedRef.current.at >= 10000 ||
        Math.abs(pos - lastLoggedRef.current.sec) >= 15;

      if (shouldPersist) {
        lastLoggedRef.current = { sec: pos, at: now };
        logWatchProgress(anime.routeId, episode.number, pos, rawDur, audioMode);
      }

      const prevSession = presenceSessionRef.current;
      const sessionKey = `${anime.routeId}::${episode.number}`;
      const jumped =
        Math.abs(pos - prevSession.lastPosSec) > 4 ||
        prevSession.isPaused !== isPausedNow ||
        prevSession.key !== sessionKey;

      if (jumped) {
        const nextStart = isPausedNow
          ? prevSession.startTimestamp
          : now - Math.floor(pos * 1000);

        presenceSessionRef.current = {
          key: sessionKey,
          startTimestamp: nextStart,
          lastPosSec: pos,
          isPaused: isPausedNow,
        };

        hasStartedPresenceRef.current = true;
        discordPresenceCoordinator.claimLeadership(anime.routeId);
        discordPresenceService.updatePlayback({
          animeTitle: anime.title,
          routeId: anime.routeId,
          episodeNumber: episode.number,
          seasonNumber: episode.season || 1,
          isPlaying: !isPausedNow,
          currentTimeSec: Math.floor(pos),
          durationSec: rawDur,
          startTimestamp: !isPausedNow ? nextStart : undefined,
          artworkUrl: presenceArtworkUrl,
          serverLabel: SERVER_DESCRIPTORS[resolvedEmbed.serverId].label,
        });
      } else {
        presenceSessionRef.current.lastPosSec = pos;
      }
    };

    const onPlay = () => {
      setIsPlaying(true);
      setHasEnded(false);
      syncProgress(false, false);
    };
    const onPause = () => {
      setIsPlaying(false);
      setIsBuffering(false);
      syncProgress(true, false);
    };
    const onPlaying = () => {
      setIsPlaying(true);
      setIsBuffering(false);
      setHasStartedPlayback(true);
      setHasDecodedFrame(true);
      setHasEnded(false);
    };
    const onWaiting = () => {
      if (!videoElement.paused) setIsBuffering(true);
    };
    const onCanPlay = () => {
      setIsBuffering(false);
      setHasDecodedFrame(true);
    };
    const onLoadedData = () => {
      setHasDecodedFrame(true);
    };
    const syncAspectRatio = () => {
      const vw = videoElement.videoWidth;
      const vh = videoElement.videoHeight;
      if (!Number.isFinite(vw) || !Number.isFinite(vh) || vw <= 0 || vh <= 0) return;
      const ratio = vw / vh;
      const clamped = Math.max(4 / 3, Math.min(2.45, ratio));
      setVideoAspectRatio(`${clamped.toFixed(4)} / 1`);
      setHasDecodedFrame(true);
    };

    if (videoElement.readyState >= 2 || videoElement.videoWidth > 0) {
      setHasDecodedFrame(true);
    }

    const onLoadedMeta = () => {
      syncAspectRatio();
      const dur =
        Number.isFinite(videoElement.duration) && videoElement.duration > 0
          ? videoElement.duration
          : episode.durationSec || 0;
      if (dur > 0) {
        setDuration(dur);
        refreshBuffer(dur);
      }
    };
    const onVideoResize = () => syncAspectRatio();
    syncAspectRatio();
    const onProgress = () => {
      const dur =
        Number.isFinite(videoElement.duration) && videoElement.duration > 0
          ? videoElement.duration
          : episode.durationSec || 0;
      refreshBuffer(dur);
    };
    const onTimeUpdate = () => syncProgress(false, false);
    const onEnded = () => {
      setIsPlaying(false);
      setIsBuffering(false);
      setHasEnded(true);
      syncProgress(true, true);
      if (playerPrefs.autoplayNext && hasNext && onNextEpisode) {
        onNextEpisode();
      }
    };

    videoElement.addEventListener('play', onPlay);
    videoElement.addEventListener('pause', onPause);
    videoElement.addEventListener('playing', onPlaying);
    videoElement.addEventListener('waiting', onWaiting);
    videoElement.addEventListener('stalled', onWaiting);
    videoElement.addEventListener('canplay', onCanPlay);
    videoElement.addEventListener('loadeddata', onLoadedData);
    videoElement.addEventListener('loadedmetadata', onLoadedMeta);
    videoElement.addEventListener('resize', onVideoResize);
    videoElement.addEventListener('progress', onProgress);
    videoElement.addEventListener('timeupdate', onTimeUpdate);
    videoElement.addEventListener('ended', onEnded);

    return () => {
      videoElement.removeEventListener('play', onPlay);
      videoElement.removeEventListener('pause', onPause);
      videoElement.removeEventListener('playing', onPlaying);
      videoElement.removeEventListener('waiting', onWaiting);
      videoElement.removeEventListener('stalled', onWaiting);
      videoElement.removeEventListener('canplay', onCanPlay);
      videoElement.removeEventListener('loadeddata', onLoadedData);
      videoElement.removeEventListener('loadedmetadata', onLoadedMeta);
      videoElement.removeEventListener('resize', onVideoResize);
      videoElement.removeEventListener('progress', onProgress);
      videoElement.removeEventListener('timeupdate', onTimeUpdate);
      videoElement.removeEventListener('ended', onEnded);
      setVideoAspectRatio('16 / 9');
    };
  }, [
    videoElement,
    resolvedEmbed.ok,
    resolvedEmbed.serverId,
    anime.routeId,
    anime.title,
    episode.number,
    episode.season,
    episode.durationSec,
    audioMode,
    hasNext,
    onNextEpisode,
    playerPrefs.autoplayNext,
    presenceArtworkUrl,
    logWatchProgress,
  ]);

  // Clean up Discord activity on episode change or unmount
  useEffect(() => {
    return () => {
      if (hasStartedPresenceRef.current) {
        hasStartedPresenceRef.current = false;
        discordPresenceService.clearActivity();
        discordPresenceCoordinator.releaseLeadership();
      }
    };
  }, [anime.routeId, episode.number]);

  const handleIframeLoad = useCallback(() => {
    if (activeEmbedKeyRef.current !== activeEmbedKey) return;
    setIframeLoaded(true);
    setTimedOut(false);
    setIframeError(false);

    const dur = episode.durationSec || 1440;
    if (lastLoggedRef.current.at === 0) {
      lastLoggedRef.current = { sec: 0, at: Date.now() };
      logWatchProgress(anime.routeId, episode.number, 0, dur, audioMode);
    }
  }, [activeEmbedKey, anime.routeId, audioMode, episode.durationSec, episode.number, logWatchProgress]);

  const handleIframeError = useCallback((reason?: string) => {
    if (activeEmbedKeyRef.current !== activeEmbedKey) return;
    setIframeError(true);
    setIframeLoaded(false);
    if (reason) setStreamErrorReason(reason);
  }, [activeEmbedKey]);

  const handleStreamExpired = useCallback(() => {
    if (activeEmbedKeyRef.current !== activeEmbedKey) return;
    // Never auto-retry AniVault silently; require explicit user Retry.
    setStreamErrorReason("This episode isn't available right now. Please try again in a little while.");
    setIframeError(true);
    setIframeLoaded(false);
  }, [activeEmbedKey]);

  const handleRetry = useCallback(() => {
    setResumePositionSec(
      videoElement && Number.isFinite(videoElement.currentTime)
        ? Math.floor(videoElement.currentTime)
        : 0
    );
    setIframeLoaded(false);
    setIframeError(false);
    setTimedOut(false);
    setProviderError(null);
    setStreamErrorReason(null);
    if (onRetryResolve) {
      onRetryResolve();
    } else {
      setReloadKey((k) => k + 1);
    }
    flashOsd('Reloading stream');
  }, [flashOsd, onRetryResolve, videoElement]);

  // Core Player Actions
  const handleTogglePlay = useCallback(() => {
    if (!videoElement) return;
    if (videoElement.ended) {
      videoElement.currentTime = 0;
      setHasEnded(false);
      videoElement.play().catch(() => {});
      triggerCenterBurst('play');
      return;
    }
    if (videoElement.paused) {
      videoElement.play().catch(() => {});
      triggerCenterBurst('play');
    } else {
      videoElement.pause();
      triggerCenterBurst('pause');
    }
    bumpControlsActivity();
  }, [bumpControlsActivity, triggerCenterBurst, videoElement]);

  const handleSeek = useCallback(
    (targetSec: number) => {
      if (!videoElement) return;
      const dur =
        Number.isFinite(videoElement.duration) && videoElement.duration > 0
          ? videoElement.duration
          : duration;
      const clamped = dur > 0 ? Math.max(0, Math.min(dur, targetSec)) : Math.max(0, targetSec);
      videoElement.currentTime = clamped;
      setCurrentTime(clamped);
      setHasEnded(false);
      bumpControlsActivity();
    },
    [bumpControlsActivity, duration, videoElement]
  );

  const handleSkipBy = useCallback(
    (deltaSec: number) => {
      const base = videoElement ? videoElement.currentTime : currentTime;
      handleSeek(base + deltaSec);
      flashOsd(`${deltaSec >= 0 ? '+' : ''}${deltaSec}s`);
    },
    [currentTime, flashOsd, handleSeek, videoElement]
  );

  const handleVolumeChange = useCallback(
    (nextVol: number) => {
      const clamped = Math.max(0, Math.min(1, nextVol));
      setVolume(clamped);
      const nextMuted = clamped === 0;
      setMuted(nextMuted);
      if (videoElement) {
        videoElement.volume = clamped;
        videoElement.muted = nextMuted;
      }
      setPlayerPrefs((p) => ({ ...p, volume: clamped, muted: nextMuted }));
      flashOsd(`Volume ${Math.round(clamped * 100)}%`);
      bumpControlsActivity();
    },
    [bumpControlsActivity, flashOsd, setPlayerPrefs, videoElement]
  );

  const handleToggleMute = useCallback(() => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (videoElement) {
      videoElement.muted = nextMuted;
      if (!nextMuted && volume === 0) {
        videoElement.volume = 0.5;
        setVolume(0.5);
      }
    }
    setPlayerPrefs((p) => ({ ...p, muted: nextMuted }));
    flashOsd(nextMuted ? 'Muted' : `Volume ${Math.round((volume || 0.5) * 100)}%`);
    bumpControlsActivity();
  }, [bumpControlsActivity, flashOsd, muted, setPlayerPrefs, videoElement, volume]);

  const handleSelectSpeed = useCallback(
    (speed: number) => {
      const safe = clampPlaybackSpeed(speed);
      setPlaybackSpeed(safe);
      if (videoElement) {
        videoElement.playbackRate = safe;
      }
      setPlayerPrefs((p) => ({ ...p, playbackSpeed: safe }));
      flashOsd(`Speed ${safe}x`);
      bumpControlsActivity();
    },
    [bumpControlsActivity, flashOsd, setPlayerPrefs, videoElement]
  );

  const handleSelectQuality = useCallback(
    (idx: number) => {
      const res = hlsControllerRef.current?.selectQuality(idx);
      if (res?.applied) {
        const label =
          idx < 0
            ? 'Auto'
            : qualityState?.levels.find((l) => l.index === idx)?.label ?? 'Updated';
        flashOsd(`Quality: ${label}`);
      }
      bumpControlsActivity();
    },
    [bumpControlsActivity, flashOsd, qualityState]
  );

  const handleSelectAudioTrack = useCallback(
    (trackId: number) => {
      const ok = hlsControllerRef.current?.selectAudioTrack(trackId);
      if (ok) {
        const tr = audioState.tracks.find((t) => t.id === trackId);
        flashOsd(`Audio: ${tr?.name ?? `Track ${trackId + 1}`}`);
      }
      bumpControlsActivity();
    },
    [audioState.tracks, bumpControlsActivity, flashOsd]
  );

  const togglePiP = useCallback(async () => {
    if (!videoElement) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (videoElement.requestPictureInPicture) {
        await videoElement.requestPictureInPicture();
      }
      bumpControlsActivity();
    } catch {
      flashOsd('PiP unavailable');
    }
  }, [bumpControlsActivity, flashOsd, videoElement]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (el?.requestFullscreen) {
      el.requestFullscreen().catch(() => {
        const safariVideo = videoElement as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
        safariVideo?.webkitEnterFullscreen?.();
      });
      return;
    }
    const safariVideo = videoElement as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    safariVideo?.webkitEnterFullscreen?.();
  }, [videoElement]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      bumpControlsActivity();
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [bumpControlsActivity]);

  // Subtitle Track Management (preserves custom ASS/VTT styling + real multi-track & Off switching)
  const applySubtitleTrackMode = useCallback(
    (trackIdx: number) => {
      selectedSubtitleRef.current = trackIdx;
      setSelectedSubtitleTrack(trackIdx);
      const textTracks = videoElement?.textTracks;
      if (!textTracks) {
        setActiveSubtitleCues([]);
        return;
      }

      const cues: string[] = [];
      for (let i = 0; i < textTracks.length; i++) {
        const tr = textTracks[i];
        if (tr.kind !== 'subtitles' && tr.kind !== 'captions') continue;
        if (i === trackIdx) {
          tr.mode = 'hidden';
          if (tr.activeCues) {
            for (let j = 0; j < tr.activeCues.length; j++) {
              const cue = tr.activeCues[j] as VTTCue;
              if (cue?.text) cues.push(cue.text);
            }
          }
        } else {
          tr.mode = 'disabled';
        }
      }
      setActiveSubtitleCues(cues);
    },
    [videoElement]
  );

  const handleSelectSubtitleTrack = useCallback(
    (trackIdx: number) => {
      applySubtitleTrackMode(trackIdx);
      if (trackIdx < 0) {
        flashOsd('Subtitles: Off');
      } else {
        const label = subtitleTracks.find((t) => t.index === trackIdx)?.label ?? `Track ${trackIdx + 1}`;
        flashOsd(`Subtitles: ${label}`);
      }
      bumpControlsActivity();
    },
    [applySubtitleTrackMode, bumpControlsActivity, flashOsd, subtitleTracks]
  );

  useEffect(() => {
    const video = videoElement;
    if (!video || !video.textTracks) {
      setSubtitleTracks([]);
      setSelectedSubtitleTrack(-1);
      selectedSubtitleRef.current = -1;
      setActiveSubtitleCues([]);
      return;
    }

    const textTracks = video.textTracks;

    const rebuildTrackList = () => {
      const next: SubtitleTrackOption[] = [];
      const embedSubs = resolvedEmbed.subtitles ?? [];
      for (let i = 0; i < textTracks.length; i++) {
        const tr = textTracks[i];
        if (tr.kind !== 'subtitles' && tr.kind !== 'captions') continue;
        const rawSub = embedSubs[next.length];
        next.push({
          index: i,
          label: tr.label || rawSub?.label || (tr.language ? tr.language.toUpperCase() : `Subtitle ${next.length + 1}`),
          lang: tr.language || rawSub?.lang || 'und',
          source: 'textTrack',
          default: Boolean(rawSub?.default || tr.mode === 'showing'),
        });
      }
      setSubtitleTracks(next);
      return next;
    };

    const syncCues = () => {
      const activeIdx = selectedSubtitleRef.current;
      if (activeIdx < 0) {
        setActiveSubtitleCues([]);
        return;
      }
      const cues: string[] = [];
      const tr = textTracks[activeIdx];
      if (tr) {
        if (tr.mode === 'showing') tr.mode = 'hidden';
        if (tr.mode === 'hidden' && tr.activeCues) {
          for (let j = 0; j < tr.activeCues.length; j++) {
            const cue = tr.activeCues[j] as VTTCue;
            if (cue?.text) cues.push(cue.text);
          }
        }
      }
      setActiveSubtitleCues(cues);
    };

    const attachTrack = (track: TextTrack, idx: number, discovered: SubtitleTrackOption[]) => {
      if (track.kind !== 'subtitles' && track.kind !== 'captions') return;
      if (selectedSubtitleRef.current < 0 && discovered.length > 0) {
        const defaultOpt = discovered.find((d) => d.default) ?? discovered[0];
        selectedSubtitleRef.current = defaultOpt.index;
        setSelectedSubtitleTrack(defaultOpt.index);
      }
      if (idx === selectedSubtitleRef.current) {
        track.mode = 'hidden';
      } else {
        track.mode = 'disabled';
      }
      track.addEventListener('cuechange', syncCues);
    };

    const initialList = rebuildTrackList();
    for (let i = 0; i < textTracks.length; i++) {
      attachTrack(textTracks[i], i, initialList);
    }
    syncCues();

    const onAddTrack = () => {
      const updated = rebuildTrackList();
      for (let i = 0; i < textTracks.length; i++) {
        textTracks[i].removeEventListener('cuechange', syncCues);
        attachTrack(textTracks[i], i, updated);
      }
      syncCues();
    };

    textTracks.addEventListener('addtrack', onAddTrack);
    return () => {
      textTracks.removeEventListener('addtrack', onAddTrack);
      for (let i = 0; i < textTracks.length; i++) {
        textTracks[i].removeEventListener('cuechange', syncCues);
      }
    };
  }, [videoElement, reloadKey, resolvedEmbed.subtitles]);

  // Keyboard shortcuts when focus is inside player shell
  const handlePlayerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (openMenu) {
          e.preventDefault();
          e.stopPropagation();
          setOpenMenu(null);
        }
        return;
      }

      const lower = e.key.toLowerCase();
      let handled = true;
      if (e.key === ' ' || lower === 'k') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSkipBy(-(playerPrefs.arrowStepSec || 5));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSkipBy(playerPrefs.arrowStepSec || 5);
      } else if (lower === 'j') {
        e.preventDefault();
        handleSkipBy(-(playerPrefs.skipStepSec || 10));
      } else if (lower === 'l') {
        e.preventDefault();
        handleSkipBy(playerPrefs.skipStepSec || 10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange(volume + 0.05);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange(volume - 0.05);
      } else if (lower === 'm') {
        e.preventDefault();
        handleToggleMute();
      } else if (lower === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (lower === 'a') {
        e.preventDefault();
        setPlayerPrefs((p) => {
          const next = !p.ambientMode;
          flashOsd(next ? 'Ambient Light: On' : 'Ambient Light: Off');
          return { ...p, ambientMode: next };
        });
      } else if (lower === 'c') {
        e.preventDefault();
        if (subtitleTracks.length > 0) {
          const nextIdx = selectedSubtitleTrack >= 0 ? -1 : subtitleTracks[0].index;
          handleSelectSubtitleTrack(nextIdx);
        } else {
          flashOsd('No subtitles available');
        }
      } else if (e.key === '[' || e.key === ']') {
        e.preventDefault();
        const currIdx = PLAYER_SPEEDS.indexOf(playbackSpeed as (typeof PLAYER_SPEEDS)[number]);
        const nextIdx =
          e.key === ']'
            ? Math.min(PLAYER_SPEEDS.length - 1, currIdx + 1)
            : Math.max(0, currIdx - 1);
        handleSelectSpeed(PLAYER_SPEEDS[nextIdx]);
      } else if (lower === 'n' && hasNext && onNextEpisode) {
        e.preventDefault();
        onNextEpisode();
      } else if (lower === 'p' && hasPrev && onPrevEpisode) {
        e.preventDefault();
        onPrevEpisode();
      } else {
        handled = false;
      }

      if (handled) {
        bumpControlsActivity();
      }
    },
    [
      bumpControlsActivity,
      flashOsd,
      handleSelectSpeed,
      handleSelectSubtitleTrack,
      handleSkipBy,
      handleToggleMute,
      handleTogglePlay,
      handleVolumeChange,
      hasNext,
      hasPrev,
      onNextEpisode,
      onPrevEpisode,
      openMenu,
      playbackSpeed,
      playerPrefs.arrowStepSec,
      playerPrefs.skipStepSec,
      selectedSubtitleTrack,
      setPlayerPrefs,
      subtitleTracks,
      toggleFullscreen,
      volume,
    ]
  );

  const heroArt = anime.banner ?? episode.thumbnail ?? anime.poster;
  const displayTitle = getDisplayTitle(anime, contentPrefs.titleLanguage === 'original');
  const animeLogoUrl = useAnimeClearLogo(Number(anime.anilistId ?? anime.id), anime.logo);

  useEffect(() => {
    setCinematicLogoError(false);
  }, [animeLogoUrl]);

  const serverMeta = SERVER_DESCRIPTORS[server];
  const ambientConfig = playerPrefs.ambientSettings ?? DEFAULT_AMBIENT_SETTINGS;
  const ambientCapabilityActive =
    playerPrefs.ambientMode &&
    resolvedEmbed.capabilities.ambientMode &&
    isAmbientActiveForLayout(ambientConfig, {
      isFullscreen,
      theaterMode: false,
    });

  const { status: liveAmbientStatus } = useLiveAmbient({
    videoElement,
    stageRef,
    videoContainerRef: containerRef,
    isFullscreen,
    theaterMode: false,
    enabled: playerPrefs.ambientMode && resolvedEmbed.capabilities.ambientMode,
    settings: ambientConfig,
    sourceKey: activeEmbedKey,
  });

  const ambientFallbackVars = {
    '--ambient-fade': `${ambientConfig.fadeDuration}ms`,
  } as React.CSSProperties;

  const subStyle = useMemo(() => resolveSubtitleStyles(captionPrefs), [captionPrefs]);

  const hasBlockingError =
    (!resolvedEmbed.ok && !resolvedEmbed.loading) || iframeError || timedOut || Boolean(providerError);
  const isWaitingForIframe =
    (resolvedEmbed.ok || resolvedEmbed.loading) && !iframeLoaded && !iframeError && !timedOut && !providerError;
  const isBusyBuffering = Boolean(isWaitingForIframe || (iframeLoaded && !hasBlockingError && isBuffering));
  const isUserPaused = Boolean(
    hasStartedPlayback && !isPlaying && !isBuffering && !hasBlockingError && !hasEnded
  );

  useEffect(() => {
    if (!isUserPaused) {
      setDebouncedPaused(false);
      return;
    }
    const timer = window.setTimeout(() => setDebouncedPaused(true), 350);
    return () => window.clearTimeout(timer);
  }, [isUserPaused]);

  const cinematicArtCandidates = useMemo(
    () =>
      buildBannerFallbackChain({
        bannerImage: anime.banner ?? anime.artwork?.banner,
        coverImageExtraLarge: anime.coverImageExtraLarge,
        coverImageLarge: anime.coverImageLarge,
        coverImage: anime.cover ?? anime.artwork?.cover ?? anime.poster ?? anime.artwork?.poster,
        poster: episode.thumbnail ?? anime.poster,
      }),
    [
      anime.artwork?.banner,
      anime.artwork?.cover,
      anime.artwork?.poster,
      anime.banner,
      anime.cover,
      anime.coverImageExtraLarge,
      anime.coverImageLarge,
      anime.poster,
      episode.thumbnail,
    ]
  );
  const cinematicArtSrc = cinematicArtCandidates[cinematicArtIdx] ?? heroArt;
  const cinematicSynopsis = useMemo(
    () => toPlainText(episode.synopsis || anime.synopsis || '', true),
    [anime.synopsis, episode.synopsis]
  );
  const cinematicMetaItems = useMemo(() => {
    const items: string[] = [];
    if (typeof anime.score === 'number' && Number.isFinite(anime.score) && anime.score > 0) {
      items.push(`★ ${anime.score.toFixed(1)}`);
    }
    items.push(`EP ${episode.number}`);
    if (typeof anime.year === 'number' && anime.year > 0) {
      items.push(String(anime.year));
    }
    for (const genre of (anime.genres || []).slice(0, 3)) {
      if (genre) items.push(genre);
    }
    return items;
  }, [anime.genres, anime.score, anime.year, episode.number]);

  const showCinematicOverlay = Boolean(
    !hasBlockingError &&
      !hasEnded &&
      openMenu === null &&
      (!hasStartedPlayback || (debouncedPaused && !isBusyBuffering && playerPrefs.pauseMenu))
  );
  const showCinematicArtwork = Boolean(
    !hasStartedPlayback && (!hasDecodedFrame || (!isPlaying && currentTime < 1))
  );
  const showMidStreamLoader = Boolean(
    hasStartedPlayback && iframeLoaded && !hasBlockingError && !hasEnded && isBuffering
  );

  const displayErrorText =
    providerError ||
    streamErrorReason ||
    (!resolvedEmbed.ok ? resolvedEmbed.errorMessage : null) ||
    (timedOut || iframeError
      ? "This episode isn't available right now. Please try again in a little while."
      : null);

  const effectiveControlsVisible = controlsVisible || openMenu !== null || !isPlaying;

  return (
    <div
      ref={shellRef}
      className="gp-shell"
      onKeyDown={handlePlayerKeyDown}
      onFocusCapture={(e) => {
        let isKeyboardControlFocus = false;
        if (e.target instanceof HTMLElement && e.target !== containerRef.current) {
          try {
            isKeyboardControlFocus = e.target.matches(':focus-visible');
          } catch {
            isKeyboardControlFocus = false;
          }
        }
        keyboardFocusRef.current = isKeyboardControlFocus;
        if (isKeyboardControlFocus) {
          bumpControlsActivity();
        }
      }}
      onBlurCapture={(e) => {
        const related = e.relatedTarget as Node | null;
        if (
          !related ||
          related === containerRef.current ||
          (shellRef.current && !shellRef.current.contains(related))
        ) {
          keyboardFocusRef.current = false;
          scheduleAutoHide();
        }
      }}
    >
      {/* Video Viewing Stage + Ambient Projection */}
      <div
        ref={stageRef}
        className="glassplayer-wrap"
        style={{ width: '100%', maxWidth: '100%', marginInline: 'auto' }}
      >
        {ambientCapabilityActive && liveAmbientStatus !== 'live' && (
          <div
            className="glassplayer-ambient is-enabled"
            style={ambientFallbackVars}
            aria-hidden="true"
          >
            <div
              className="glassplayer-ambient__fallback"
              style={{ backgroundImage: `url(${heroArt})` }}
            />
          </div>
        )}

        <div
          ref={containerRef}
          className={`glassplayer${ambientCapabilityActive ? ' is-ambient' : ''}${
            isFullscreen ? ' is-fullscreen' : ''
          }${effectiveControlsVisible ? ' is-controls-visible' : ''}`}
          data-ambient={ambientCapabilityActive ? 'true' : 'false'}
          style={{ ['--player-aspect-ratio' as string]: videoAspectRatio } as React.CSSProperties}
          tabIndex={0}
          aria-label={`${anime.title} Episode ${episode.number} video player`}
          onMouseMove={() => {
            lastPointerTypeRef.current = 'mouse';
            bumpControlsActivity();
          }}
          onMouseLeave={scheduleAutoHide}
          onPointerDownCapture={(e) => {
            const pType = e.pointerType || 'mouse';
            lastPointerTypeRef.current = pType;
            activePointerDownRef.current = true;
            touchRevealOnlyClickRef.current =
              pType === 'touch' && !controlsVisibleRef.current && isPlayingRef.current;
            bumpControlsActivity();
          }}
          onClickCapture={(e) => {
            if (touchRevealOnlyClickRef.current) {
              touchRevealOnlyClickRef.current = false;
              e.stopPropagation();
              bumpControlsActivity();
            }
          }}
          onClick={(e) => {
            if (!iframeLoaded || hasBlockingError) return;
            const target = e.target as HTMLElement;
            if (target.closest('button, input, [role="slider"], .glassplayer__controls, .glassplayer__menu, .gp-invideo-settings, .glassplayer__center-play, .gp-state-card')) return;
            if (openMenu) {
              setOpenMenu(null);
              return;
            }
            if (lastPointerTypeRef.current === 'touch' || isMobile) {
              bumpControlsActivity();
            } else {
              handleTogglePlay();
            }
          }}
          onDoubleClick={(e) => {
            const target = e.target as HTMLElement;
            if (target.closest('button, input, [role="slider"], .glassplayer__controls, .glassplayer__menu, .gp-invideo-settings, .glassplayer__center-play, .gp-state-card')) return;
            toggleFullscreen();
          }}
        >
          <div className="gp-video-layer">
            {resolvedEmbed.ok && !providerError ? (
              <EmbedFrame
                resolved={resolvedEmbed}
                title={`${anime.title} — Episode ${episode.number} (${serverMeta.label})`}
                reloadKey={reloadKey}
                autoplay={playerPrefs.autoplayNext}
                resumePositionSec={resumePositionSec}
                controllerRef={hlsControllerRef}
                onLoad={handleIframeLoad}
                onError={handleIframeError}
                onStreamExpired={handleStreamExpired}
                onQualityStateChange={(qs) => {
                  setQualityState(qs);
                  onQualityStateChange?.(qs);
                }}
                onAudioStateChange={setAudioState}
                onQualityWarning={flashOsd}
                onVideoElement={setVideoElement}
              />
            ) : (
              <div
                className="glassplayer__poster-layer"
                style={{ backgroundImage: `url(${heroArt})`, opacity: 0.32 }}
                aria-hidden="true"
              />
            )}
          </div>

          {/* Cinematic Paused & Buffering Overlay (strictly scoped inside .glassplayer) */}
          <div
            className={`gp-cinematic-overlay${showCinematicOverlay ? ' is-visible' : ''}`}
            aria-hidden={!showCinematicOverlay}
          >
            {showCinematicArtwork && cinematicArtSrc && (
              <img
                src={cinematicArtSrc}
                alt=""
                className="gp-cinematic-overlay__backdrop"
                referrerPolicy="no-referrer"
                onError={() => {
                  setCinematicArtIdx((prev) =>
                    prev + 1 < cinematicArtCandidates.length ? prev + 1 : prev
                  );
                }}
              />
            )}
            <div className="gp-cinematic-overlay__scrim" aria-hidden="true" />
            <div className="gp-cinematic-overlay__content">
              {animeLogoUrl && !cinematicLogoError ? (
                <img
                  src={animeLogoUrl}
                  alt={displayTitle}
                  className="gp-cinematic-overlay__logo"
                  referrerPolicy="no-referrer"
                  onError={() => setCinematicLogoError(true)}
                />
              ) : (
                <h2 className="gp-cinematic-overlay__title">{displayTitle}</h2>
              )}

              {cinematicMetaItems.length > 0 && (
                <div className="gp-cinematic-overlay__meta">
                  {cinematicMetaItems.map((item, idx) => (
                    <React.Fragment key={`${item}-${idx}`}>
                      {idx > 0 && <span className="gp-cinematic-overlay__meta-sep" aria-hidden="true">·</span>}
                      <span>{item}</span>
                    </React.Fragment>
                  ))}
                </div>
              )}

              {cinematicSynopsis && (
                <p className="gp-cinematic-overlay__synopsis">{cinematicSynopsis}</p>
              )}

              {!hasStartedPlayback && isBusyBuffering && (
                <div className="gp-cinematic-overlay__status" role="status" aria-live="polite">
                  <span className="gp-cinematic-overlay__spinner" aria-hidden="true" />
                  <span>{isWaitingForIframe ? 'Connecting...' : 'Buffering...'}</span>
                </div>
              )}
            </div>
          </div>

          {/* Mid-Stream Network / HLS Buffering Spinner (kept separate from title/logo overlay) */}
          {showMidStreamLoader && (
            <div className="gp-midstream-loader" role="status" aria-live="polite" aria-label="Loading video">
              <span className="gp-midstream-loader__ring" aria-hidden="true" />
              <span className="gp-midstream-loader__label">Loading...</span>
            </div>
          )}

          {/* Restrained Play/Pause Center Burst */}
          {centerBurst && !hasBlockingError && (
            <div className="gp-center-burst" aria-hidden="true">
              {centerBurst === 'play' ? <Play size={26} fill="currentColor" /> : <Pause size={26} fill="currentColor" />}
            </div>
          )}

          {/* Friendly Error or Playback Ended Overlay */}
          {(hasBlockingError || (hasEnded && !isPlaying)) && (
            <PlayerErrorState
              mode={hasBlockingError ? 'error' : 'ended'}
              anime={anime}
              episode={episode}
              audioMode={audioMode}
              server={server}
              errorMessage={displayErrorText}
              canRetry={resolvedEmbed.ok || resolvedEmbed.errorCode === 'api_error'}
              onRetry={resolvedEmbed.ok ? handleRetry : onRetryResolve}
              onReplay={() => handleSeek(0)}
              onNextEpisode={onNextEpisode}
              hasNext={hasNext}
              onSelectServer={onSelectServer}
            />
          )}

          {/* Custom Styled ASS/VTT Subtitles (preserved with full SubtitleSettingsControls parity) */}
          {activeSubtitleCues.length > 0 && !hasBlockingError && (
            <div
              className="glassplayer__custom-subtitles"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: `${subStyle.verticalPercent}%`,
                zIndex: 6,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                pointerEvents: 'none',
                padding: '0 16px',
                transition: 'bottom 0.2s ease',
              }}
            >
              {activeSubtitleCues.map((text, idx) => (
                <RichText
                  key={idx}
                  text={text}
                  mode="inline"
                  as="span"
                  className="glassplayer__subtitle-line"
                  style={{
                    display: 'inline-block',
                    fontFamily: subStyle.fontFam,
                    fontSize: `clamp(13px, ${2.2 * subStyle.fontScale}vw, ${26 * subStyle.fontScale}px)`,
                    color: captionPrefs.fontColor,
                    fontWeight: captionPrefs.fontWeight === 'bold' ? 700 : 500,
                    fontStyle: captionPrefs.italic ? 'italic' : 'normal',
                    textTransform: captionPrefs.uppercase ? 'uppercase' : 'none',
                    backgroundColor: subStyle.bgRgba,
                    textShadow: subStyle.textShadow,
                    padding: subStyle.bgRgba !== 'transparent' ? '4px 10px' : '2px 4px',
                    borderRadius: 6,
                    lineHeight: 1.35,
                    textAlign: 'center',
                    maxWidth: '92%',
                    whiteSpace: 'pre-wrap',
                    marginBottom: 4,
                  }}
                />
              ))}
            </div>
          )}

          {/* Transient OSD pill */}
          {osd && (
            <div
              className={`glassplayer__osd ${
                playerPrefs.toastPosition === 'center' ? 'glassplayer__osd--center' : 'glassplayer__osd--top'
              }`}
              style={{ zIndex: 7 }}
            >
              {osd}
            </div>
          )}

          {/* Complete In-Video Overlay Controls matching E:\ani.pm-main Reference Architecture */}
          {iframeLoaded && !hasBlockingError && (
            <PlayerOverlayControls
              visible={effectiveControlsVisible}
              animeTitle={displayTitle}
              animeLogoUrl={animeLogoUrl ?? undefined}
              isFullscreen={isFullscreen}
              isPlaying={isPlaying}
              isBusyOverlay={Boolean(isWaitingForIframe || hasBlockingError || (hasEnded && !isPlaying))}
              onTogglePlay={handleTogglePlay}
              currentTime={currentTime}
              duration={duration}
              bufferedRanges={bufferedRanges}
              onSeek={handleSeek}
              skipStepSec={playerPrefs.skipStepSec || 10}
              onSkipBy={handleSkipBy}
              volume={volume}
              muted={muted}
              onVolumeChange={handleVolumeChange}
              onToggleMute={handleToggleMute}
              playbackSpeed={playbackSpeed}
              onSelectSpeed={handleSelectSpeed}
              qualityState={qualityState}
              onSelectQuality={handleSelectQuality}
              audioState={audioState}
              onSelectAudioTrack={handleSelectAudioTrack}
              audioMode={audioMode}
              onToggleAudioMode={onToggleAudioMode}
              supportsSubDub={serverMeta.capabilities.supportsSubDub}
              subtitleTracks={subtitleTracks}
              selectedSubtitleTrack={selectedSubtitleTrack}
              onSelectSubtitleTrack={handleSelectSubtitleTrack}
              autoplayNext={playerPrefs.autoplayNext}
              autoplaySupported={resolvedEmbed.capabilities.autoplay}
              onToggleAutoplay={() => {
                if (resolvedEmbed.capabilities.autoplay) {
                  setPlayerPrefs((p) => ({ ...p, autoplayNext: !p.autoplayNext }));
                  bumpControlsActivity();
                }
              }}
              autoSkip={playerPrefs.autoSkip}
              autoSkipSupported={resolvedEmbed.capabilities.autoSkip}
              onToggleAutoSkip={() => {
                if (resolvedEmbed.capabilities.autoSkip) {
                  setPlayerPrefs((p) => ({ ...p, autoSkip: !p.autoSkip }));
                  bumpControlsActivity();
                }
              }}
              ambientMode={playerPrefs.ambientMode}
              onToggleAmbient={() => {
                setPlayerPrefs((p) => ({ ...p, ambientMode: !p.ambientMode }));
                bumpControlsActivity();
              }}
              onTogglePiP={() => {
                void togglePiP();
              }}
              onToggleFullscreen={toggleFullscreen}
              hasPrev={hasPrev}
              hasNext={hasNext}
              onPrevEpisode={onPrevEpisode}
              onNextEpisode={onNextEpisode}
              openMenu={openMenu}
              setOpenMenu={handleSetOpenMenu}
              settingsCategory={settingsCategory}
              setSettingsCategory={setSettingsCategory}
              serverLabel={serverMeta.label}
            />
          )}
        </div>
      </div>
    </div>
  );
};
