import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  getSupabaseClient,
  hasStoredSupabaseSession,
  signOutSupabase,
} from '@/src/services/supabase';
import {
  DEFAULT_LOCALE,
  detectBrowserLocale,
  getDetectedBrowserLanguageName,
  getLocaleDir,
  getLocaleEntry,
  getNavigatorLanguages,
  isValidLocale,
  LOCALES,
} from '@/src/i18n/locales';
import {
  detectUserTimeZone,
  isValidTimeZone,
} from '@/src/utils/scheduleTimezone';
import { translate, ensureLocaleLoaded } from '@/src/i18n/translations';
import type { LocaleEntry, LocaleTag, TextDir } from '@/src/types/i18n';
import type {
  AmbientSettings,
  CaptionSettings,
  ContentPreferences,
  DiscordPresencePreferences,
  PlayerPreferences,
  PrivacyPreferences,
  ThemePreferences,
} from '@/src/types/settings';
import {
  DEFAULT_AMBIENT_SETTINGS,
  normalizeAmbientSettings,
} from '@/src/services/player/ambientSettings';
import { discordPresenceService } from '@/src/services/discordPresenceService';
import type { AuthProvider, UserProfile, WatchStatus } from '@/src/types/user';
import type { ForumCategory, ForumThread, WatchRoom } from '@/src/types/community';
import {
  computeWatchTimeMinutes,
  createFolder,
  INITIAL_LIBRARY_STATE,
  LibraryState,
  parseImportedLibraryBackup,
  recordWatchProgress,
  removeFromLibrary,
  setWatchStatus,
  toggleFolderItem,
  toggleTitleLike,
} from '@/src/utils/libraryStore';
import { applyThemeToDocument } from '@/src/utils/themeUtils';
import {
  INITIAL_COMMUNITY_THREADS,
  INITIAL_WATCH_ROOMS,
} from '@/src/data/catalogHelpers';
import { apiClient, UserProfileResponse } from '@/src/services/apiClient';
import { emailAuth, isAuthUserEmailVerified } from '@/src/services/emailAuth';
import { pushNotifications } from '@/src/services/pushNotifications';

function buildUserProfileFromMeData(
  meData: UserProfileResponse,
  fallbackProvider: AuthProvider = 'email'
): UserProfile {
  const displayName =
    meData.profile?.displayName ||
    meData.profile?.username ||
    (meData.user.user_metadata?.full_name as string) ||
    (meData.user.user_metadata?.name as string) ||
    (meData.user.email ? meData.user.email.split('@')[0] : 'User');

  const rawHandle =
    meData.profile?.username ||
    (meData.user.user_metadata?.username as string) ||
    (meData.user.email ? meData.user.email.split('@')[0] : 'user');
  const handleName = rawHandle.toLowerCase().replace(/[^a-z0-9]/g, '');

  const resolvedProvider =
    (meData.user.app_metadata?.provider as AuthProvider) || fallbackProvider;

  let cachedStyle: {
    avatarDecoration?: string;
    bannerEffect?: string;
    bannerUrl?: string;
    banner?: string;
    usernameGlow?: string | null;
    visibility?: any;
  } = {};
  try {
    const rawStyle = localStorage.getItem(`7anime:custom_style:${meData.user.id}`);
    if (rawStyle) cachedStyle = JSON.parse(rawStyle);
  } catch {}

  const avatarDecoration =
    meData.profile?.avatarDecoration ||
    cachedStyle.avatarDecoration ||
    (meData.user.user_metadata?.avatar_decoration as any) ||
    (meData.user.user_metadata?.avatarDecoration as any) ||
    'none';

  const bannerEffect =
    meData.profile?.bannerEffect ||
    cachedStyle.bannerEffect ||
    (meData.user.user_metadata?.banner_effect as any) ||
    (meData.user.user_metadata?.bannerEffect as any) ||
    'none';

  const bannerUrl =
    meData.profile?.bannerUrl ||
    cachedStyle.bannerUrl ||
    (meData.user.user_metadata?.banner_url as any) ||
    (meData.user.user_metadata?.bannerUrl as any) ||
    null;

  return {
    id: meData.user.id,
    username: displayName,
    handle: `@${handleName || 'user'}`,
    avatar:
      meData.profile?.avatarUrl ||
      (meData.user.user_metadata?.avatar_url as string) ||
      (meData.user.user_metadata?.picture as string) ||
      null,
    accentColor: '#8ac4ff',
    avatarDecoration: avatarDecoration as any,
    bannerEffect: bannerEffect as any,
    bannerUrl: bannerUrl || undefined,
    banner: bannerUrl || undefined,
    usernameGlow:
      (meData.profile as any)?.username_glow ||
      (meData.profile as any)?.usernameGlow ||
      cachedStyle.usernameGlow ||
      null,
    visibility: (meData.profile as any)?.visibility || cachedStyle.visibility || undefined,
    frameStyle: (meData.profile?.frameStyle as any) || 'none',
    bio: meData.profile?.bio || 'Watching subbed & dubbed anime in HD on 7Anime.',
    level:
      typeof (meData.user.user_metadata as any)?.level === 'number'
        ? (meData.user.user_metadata as any).level
        : typeof (meData.profile as any)?.level === 'number'
          ? (meData.profile as any).level
          : 0,
    xp:
      typeof (meData.user.user_metadata as any)?.xp === 'number'
        ? (meData.user.user_metadata as any).xp
        : typeof (meData.profile as any)?.xp === 'number'
          ? (meData.profile as any).xp
          : 0,
    nextLevelXp: 75,
    isVip: Boolean(
      meData.user.user_metadata?.isVip ||
      meData.user.user_metadata?.vip ||
      meData.user.app_metadata?.isVip ||
      meData.user.app_metadata?.claims_admin
    ),
    provider: resolvedProvider,
    joinedAt: meData.user.createdAt
      ? String(new Date(meData.user.createdAt).getFullYear())
      : '2026',
  };
}

const STORAGE_KEYS = {
  locale: '7anime:locale:v1',
  timeZone: '7anime:timezone:v1',
  theme: '7anime:theme:v1',
  content: '7anime:content:v1',
  player: '7anime:player:v1',
  captions: '7anime:captions:v1',
  privacy: '7anime:privacy:v1',
  discord: '7anime:discord:v1',
  library: '7anime:library:v1',
  user: '7anime:user:v1',
  recentSearches: '7anime:recent-searches:v1',
};

export const DEFAULT_THEME_PREFS: ThemePreferences = {
  theme: 'graphite',
  followSystem: false,
  accentColor: '#b29ce0',
  colorPagesAfterTitle: true,
  textSize: 'medium',
  animations: true,
  backdropBlur: true,
  customColors: {
    bg: '#100e11',
    surface: '#24202b',
    accent: '#b29ce0',
    text: '#eeeaf1',
  },
};

export const DEFAULT_CONTENT_PREFS: ContentPreferences = {
  titleLanguage: 'english',
  defaultSort: 'trending',
  catalogLanguage: 'any',
  showContinueWatchingOnHome: true,
  showEpisodeThumbsOnHome: true,
  showMature18Plus: false,
};

export const DEFAULT_PLAYER_PREFS: PlayerPreferences = {
  preferredAudio: 'sub',
  defaultServer: 'server1',
  autoplayNext: true,
  autoSkip: true,
  skipFiller: false,
  markWatchedPercent: 90,
  skipStepSec: 10,
  longSkipSec: 90,
  arrowStepSec: 5,
  controlBarSize: 70,
  videoSize: 100,
  playerSize: 100,
  toastPosition: 'top',
  toastDurationSec: 1.1,
  pauseMenu: true,
  ambientMode: true,
  ambientSettings: DEFAULT_AMBIENT_SETTINGS,
  lightsOffBrightness: 8,
  theaterMode: false,
  lightsOff: false,
  controlButtons: {
    volume: true,
    captions: true,
    cast: true,
    airplay: true,
    pip: true,
    fillTab: true,
    fullscreen: true,
    prevNext: true,
    autoplaySwitch: true,
  },
};

export const DEFAULT_CAPTION_PREFS: CaptionSettings = {
  fontFamily: 'default',
  fontSize: 'normal',
  fontColor: '#FFFFFF',
  fontWeight: 'bold',
  italic: false,
  uppercase: false,
  bgColor: '#000000',
  bgOpacity: 'strong',
  edgeStyle: 'drop',
  verticalPosition: 'bottom',
};

export const DEFAULT_PRIVACY_PREFS: PrivacyPreferences = {
  audienceAnalytics: false,
  playbackDiagnostics: false,
};

export const DEFAULT_DISCORD_PREFS: DiscordPresencePreferences = {
  enabled: false,
  autoShare: true,
  hideTitle: false,
  hideEpisode: false,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

interface ToastMessage {
  id: number;
  text: string;
  tone?: 'info' | 'error';
}

interface AppContextValue {
  // i18n & timezone
  locale: LocaleTag;
  localePreference: 'auto' | LocaleTag;
  detectedLocaleLabel: string;
  localeEntry: LocaleEntry;
  locales: readonly LocaleEntry[];
  dir: TextDir;
  setLocale: (tag: LocaleTag) => void;
  resetLocaleToAuto: () => void;
  timeZone: string;
  timeZonePreference: 'auto' | string;
  detectedTimeZone: string;
  setTimeZonePreference: (tz: 'auto' | string) => void;
  t: (key: string, params?: Record<string, string | number>) => string;

  // Preferences
  themePrefs: ThemePreferences;
  setThemePrefs: React.Dispatch<React.SetStateAction<ThemePreferences>>;
  contentPrefs: ContentPreferences;
  setContentPrefs: React.Dispatch<React.SetStateAction<ContentPreferences>>;
  playerPrefs: PlayerPreferences;
  setPlayerPrefs: React.Dispatch<React.SetStateAction<PlayerPreferences>>;
  captionPrefs: CaptionSettings;
  setCaptionPrefs: React.Dispatch<React.SetStateAction<CaptionSettings>>;
  privacyPrefs: PrivacyPreferences;
  setPrivacyPrefs: React.Dispatch<React.SetStateAction<PrivacyPreferences>>;
  discordPrefs: DiscordPresencePreferences;
  setDiscordPrefs: React.Dispatch<React.SetStateAction<DiscordPresencePreferences>>;
  resetPlayerPrefs: () => void;

  // Auth & Profile
  user: UserProfile | null;
  authInitializing: boolean;
  applyVerifiedAuthSession: (
    meData: UserProfileResponse,
    fallbackProvider?: AuthProvider,
    options?: { toastMessage?: string; closeAuthModal?: boolean }
  ) => void;
  passwordRecoveryActive: boolean;
  recoveryError: string | null;
  clearPasswordRecovery: () => void;
  clearRecoveryError: () => void;
  signOut: () => void;
  updateUserProfile: (patch: Partial<UserProfile>) => void;

  // Library
  library: LibraryState;
  setAnimeStatus: (routeId: string, status: WatchStatus) => void;
  removeAnimeFromLibrary: (routeId: string) => void;
  toggleAnimeInFolder: (folderId: string, routeId: string) => void;
  addLibraryFolder: (name: string, initialRouteId?: string) => void;
  logWatchProgress: (routeId: string, episode: number, positionSec: number, durationSec: number, audioMode: 'sub' | 'dub') => void;
  toggleLikeAnime: (routeId: string) => void;
  clearHistory: () => void;
  exportStorageJson: () => string;
  importBackupJson: (raw: string) => boolean;
  resetDeviceData: () => void;
  watchTimeMinutes: number;

  // Search & Recent
  recentSearches: string[];
  addRecentSearch: (q: string) => void;
  clearRecentSearches: () => void;

  // Social
  threads: ForumThread[];
  createThread: (title: string, category: ForumCategory, body: string) => ForumThread;
  replyToThread: (threadId: string, body: string) => void;
  watchRooms: WatchRoom[];
  createWatchRoom: (opts: { name: string; routeId: string; hostName: string; isPublic: boolean }) => WatchRoom;

  // Overlays & UI state
  searchOpen: boolean;
  setSearchOpen: (v: boolean) => void;
  authOpen: boolean;
  setAuthOpen: (v: boolean) => void;
  reportOpen: boolean;
  setReportOpen: (v: boolean) => void;
  requestAnimeOpen: boolean;
  setRequestAnimeOpen: (v: boolean) => void;
  backupBannerDismissed: boolean;
  dismissBackupBanner: () => void;
  showToast: (text: string, tone?: 'info' | 'error') => void;
  toast: ToastMessage | null;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [localePreference, setLocalePreferenceState] = useState<'auto' | LocaleTag>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.locale);
      if (isValidLocale(saved)) return saved;
    } catch {
      // ignore storage read errors
    }
    return 'auto';
  });

  const [locale, setLocaleState] = useState<LocaleTag>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.locale);
      if (isValidLocale(saved)) return saved;
      return detectBrowserLocale(getNavigatorLanguages());
    } catch {
      return DEFAULT_LOCALE;
    }
  });

  const [timeZonePreference, setTimeZonePreferenceState] = useState<'auto' | string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.timeZone);
      if (isValidTimeZone(saved)) return saved;
    } catch {
      // ignore storage read errors
    }
    return 'auto';
  });

  const detectedTimeZone = useMemo(() => detectUserTimeZone(), []);
  const timeZone = timeZonePreference === 'auto' ? detectedTimeZone : timeZonePreference;
  const detectedLocaleLabel = useMemo(() => getDetectedBrowserLanguageName(), []);

  const [themePrefs, setThemePrefs] = useState<ThemePreferences>(() =>
    readJson(STORAGE_KEYS.theme, DEFAULT_THEME_PREFS)
  );
  const [contentPrefs, setContentPrefs] = useState<ContentPreferences>(() =>
    readJson(STORAGE_KEYS.content, DEFAULT_CONTENT_PREFS)
  );
  const [playerPrefs, setPlayerPrefsState] = useState<PlayerPreferences>(() => {
    const merged = readJson(STORAGE_KEYS.player, DEFAULT_PLAYER_PREFS);
    const normalizedAmbient = normalizeAmbientSettings(
      merged.ambientSettings,
      typeof merged.ambientMode === 'boolean' ? merged.ambientMode : DEFAULT_PLAYER_PREFS.ambientMode
    );
    return {
      ...merged,
      controlButtons: {
        ...DEFAULT_PLAYER_PREFS.controlButtons,
        ...(merged.controlButtons ?? {}),
      },
      ambientMode: normalizedAmbient.enabled,
      ambientSettings: normalizedAmbient,
    };
  });

  const setPlayerPrefs = useCallback<React.Dispatch<React.SetStateAction<PlayerPreferences>>>(
    (action) => {
      setPlayerPrefsState((prev) => {
        const draft = typeof action === 'function' ? action(prev) : action;
        const ambientSettingsChanged = draft.ambientSettings !== prev.ambientSettings;
        const ambientModeChanged = draft.ambientMode !== prev.ambientMode;

        const targetEnabled = ambientSettingsChanged
          ? Boolean(draft.ambientSettings?.enabled ?? draft.ambientMode)
          : ambientModeChanged
            ? Boolean(draft.ambientMode)
            : Boolean(draft.ambientSettings?.enabled ?? draft.ambientMode);

        const normalizedAmbient: AmbientSettings = normalizeAmbientSettings(
          {
            ...(draft.ambientSettings ?? prev.ambientSettings),
            enabled: targetEnabled,
          },
          targetEnabled
        );

        return {
          ...DEFAULT_PLAYER_PREFS,
          ...draft,
          controlButtons: {
            ...DEFAULT_PLAYER_PREFS.controlButtons,
            ...(draft.controlButtons ?? prev.controlButtons),
          },
          ambientMode: normalizedAmbient.enabled,
          ambientSettings: normalizedAmbient,
        };
      });
    },
    []
  );
  const [captionPrefs, setCaptionPrefs] = useState<CaptionSettings>(() =>
    readJson(STORAGE_KEYS.captions, DEFAULT_CAPTION_PREFS)
  );
  const [privacyPrefs, setPrivacyPrefs] = useState<PrivacyPreferences>(() =>
    readJson(STORAGE_KEYS.privacy, DEFAULT_PRIVACY_PREFS)
  );
  const [discordPrefs, setDiscordPrefs] = useState<DiscordPresencePreferences>(() =>
    readJson(STORAGE_KEYS.discord, DEFAULT_DISCORD_PREFS)
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.discord, JSON.stringify(discordPrefs));
    } catch {}
    discordPresenceService.updatePrefs(discordPrefs);
  }, [discordPrefs]);

  useEffect(() => {
    discordPresenceService.init(discordPrefs);
  }, []);

  const [library, setLibrary] = useState<LibraryState>(() =>
    readJson(STORAGE_KEYS.library, INITIAL_LIBRARY_STATE)
  );

  // Never hydrate authenticated user from unverified localStorage before session verification completes
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authInitializing, setAuthInitializing] = useState<boolean>(true);
  const [passwordRecoveryActive, setPasswordRecoveryActive] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.recentSearches);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [threads, setThreads] = useState<ForumThread[]>(INITIAL_COMMUNITY_THREADS);
  const [watchRooms, setWatchRooms] = useState<WatchRoom[]>(INITIAL_WATCH_ROOMS);

  // Overlays
  const [searchOpen, setSearchOpen] = useState(false);

  // Dynamically hydrate extracted non-English locales only when needed
  const [, setLocaleBundleRev] = useState(0);
  useEffect(() => {
    let active = true;
    void ensureLocaleLoaded(locale).then((newlyLoaded) => {
      if (active && newlyLoaded) {
        setLocaleBundleRev((r) => r + 1);
      }
    });
    return () => {
      active = false;
    };
  }, [locale]);

  const [authOpen, setAuthOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [requestAnimeOpen, setRequestAnimeOpen] = useState(false);
  const [backupBannerDismissed, setBackupBannerDismissed] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, text, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 2800);
  }, []);

  // Apply locale & dir to <html> (never auto-persists automatic browser detection as a manual override)
  useEffect(() => {
    const dir = getLocaleDir(locale);
    document.documentElement.setAttribute('lang', locale);
    document.documentElement.setAttribute('dir', dir);
  }, [locale]);

  // Apply theme & accent to <html>
  useEffect(() => {
    applyThemeToDocument(themePrefs);
    try {
      localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(themePrefs));
    } catch {}
  }, [themePrefs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.content, JSON.stringify(contentPrefs));
    } catch {}
  }, [contentPrefs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.player, JSON.stringify(playerPrefs));
    } catch {}
  }, [playerPrefs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.captions, JSON.stringify(captionPrefs));
    } catch {}
  }, [captionPrefs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.privacy, JSON.stringify(privacyPrefs));
    } catch {}
  }, [privacyPrefs]);

  // Debounced persistence for library state to avoid main-thread JSON serialization on rapid progress updates
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.library, JSON.stringify(library));
      } catch {}
    }, 400);
    return () => window.clearTimeout(timer);
  }, [library]);

  useEffect(() => {
    try {
      if (user) localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(user));
      else localStorage.removeItem(STORAGE_KEYS.user);
    } catch {}
  }, [user]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.recentSearches, JSON.stringify(recentSearches));
    } catch {}
  }, [recentSearches]);

  // Global search shortcuts (/ and Ctrl+K / Cmd+K) and overlay controls
  useEffect(() => {
    const isEditable = (el: EventTarget | null): boolean => {
      if (!el || !(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (el.getAttribute('role') === 'textbox') return true;
      return false;
    };

    const onKey = (e: KeyboardEvent) => {
      // 1. Ctrl+K or Cmd+K shortcut
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }

      // 2. '/' Quick Search shortcut (must not trigger in input/textarea/select/contenteditable or with modifier keys)
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (!isEditable(e.target)) {
          e.preventDefault();
          setSearchOpen(true);
          return;
        }
      }

      // 3. Escape closes search & modals
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setAuthOpen(false);
        setReportOpen(false);
        setRequestAnimeOpen(false);
      }
    };

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const setLocale = useCallback((tag: LocaleTag) => {
    if (!isValidLocale(tag)) return;
    setLocalePreferenceState(tag);
    setLocaleState(tag);
    try {
      localStorage.setItem(STORAGE_KEYS.locale, tag);
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const resetLocaleToAuto = useCallback(() => {
    setLocalePreferenceState('auto');
    setLocaleState(detectBrowserLocale(getNavigatorLanguages()));
    try {
      localStorage.removeItem(STORAGE_KEYS.locale);
    } catch {
      // ignore storage errors
    }
  }, []);

  const setTimeZonePreference = useCallback((tz: 'auto' | string) => {
    if (tz === 'auto') {
      setTimeZonePreferenceState('auto');
      try {
        localStorage.removeItem(STORAGE_KEYS.timeZone);
      } catch {
        // ignore storage errors
      }
      return;
    }
    if (!isValidTimeZone(tz)) return;
    setTimeZonePreferenceState(tz);
    try {
      localStorage.setItem(STORAGE_KEYS.timeZone, tz);
    } catch {
      // ignore storage errors
    }
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => translate(locale, key, params),
    [locale]
  );

  // Refs to track active user ID and ongoing sync to prevent duplicate session initialization
  const currentUserIdRef = useRef<string | null>(null);
  const isSyncingRef = useRef<boolean>(false);
  const ensureAuthListenerRef = useRef<(() => Promise<void>) | null>(null);

  const clearPasswordRecovery = useCallback(() => {
    setPasswordRecoveryActive(false);
  }, []);

  const clearRecoveryError = useCallback(() => {
    setRecoveryError(null);
  }, []);

  const applyVerifiedAuthSession = useCallback(
    (
      meData: UserProfileResponse,
      fallbackProvider: AuthProvider = 'email',
      options: { toastMessage?: string; closeAuthModal?: boolean } = {}
    ) => {
      const profile = buildUserProfileFromMeData(meData, fallbackProvider);
      currentUserIdRef.current = profile.id;
      void pushNotifications.syncAuthTransition(profile.id);
      setUser(profile);
      if (options.closeAuthModal !== false) {
        setAuthOpen(false);
      }
      if (options.toastMessage) {
        showToast(options.toastMessage);
      }
    },
    [showToast]
  );

  // Secure OAuth redirect callback handler and session restoration
  useEffect(() => {
    let isMounted = true;

    // Helper: Synchronizes an authenticated Supabase session with the backend-verified user profile
    const syncUserProfile = async (
      session: any,
      fallbackProvider: AuthProvider = 'email',
      showWelcomeToast = true,
      closeAuthModal = true
    ): Promise<boolean> => {
      if (!session?.access_token || !session?.user?.id) return false;
      if (isSyncingRef.current) return false;
      if (currentUserIdRef.current === session.user.id) return true;

      isSyncingRef.current = true;
      try {
        apiClient.saveSession(session);
        const meData = await apiClient.getMe();
        if (!isMounted) return false;

        if (!meData?.user?.id || !isAuthUserEmailVerified(meData.user)) {
          apiClient.clearSession();
          currentUserIdRef.current = null;
          void pushNotifications.syncAuthTransition(null);
          setUser(null);
          return false;
        }

        const profile = buildUserProfileFromMeData(meData, fallbackProvider);
        applyVerifiedAuthSession(meData, fallbackProvider, {
          toastMessage: showWelcomeToast ? `Signed in as ${profile.username}` : undefined,
          closeAuthModal,
        });
        return true;
      } catch (err) {
        console.warn('[AppContext] Profile synchronization error:', err);
        apiClient.clearSession();
        currentUserIdRef.current = null;
        if (isMounted) setUser(null);
        return false;
      } finally {
        isSyncingRef.current = false;
      }
    };

    let authUnsubscribe: (() => void) | null = null;
    let listenerAttached = false;

    const isOnRecoveryRoute = () =>
      typeof window !== 'undefined' &&
      (window.location.pathname === '/reset-password' || window.location.pathname === '/update-password');

    const attachSupabaseAuthListener = (sb: Awaited<ReturnType<typeof getSupabaseClient>>) => {
      if (!isMounted || listenerAttached) return;
      listenerAttached = true;
      const {
        data: { subscription },
      } = sb.auth.onAuthStateChange(async (event, session) => {
        if (!isMounted) return;

        if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'PASSWORD_RECOVERY') && session) {
          apiClient.saveSession(session);
          if (event === 'PASSWORD_RECOVERY') {
            setRecoveryError(null);
            setPasswordRecoveryActive(true);
            if (!isOnRecoveryRoute()) {
              setAuthOpen(true);
            }
          }
          if (currentUserIdRef.current !== session.user.id) {
            await syncUserProfile(
              session,
              (session.user.app_metadata?.provider as AuthProvider) || 'email',
              event !== 'TOKEN_REFRESHED' && event !== 'PASSWORD_RECOVERY',
              event !== 'PASSWORD_RECOVERY' && !isOnRecoveryRoute()
            );
          }
        } else if (event === 'SIGNED_OUT') {
          const tokenBeforeClear = apiClient.getAuthToken();
          apiClient.clearSession();
          currentUserIdRef.current = null;
          setPasswordRecoveryActive(false);
          void pushNotifications.syncAuthTransition(null, tokenBeforeClear);
          setUser(null);
        }
      });
      authUnsubscribe = () => subscription.unsubscribe();
    };

    const initializeAuth = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const rawHash = window.location.hash || '';
        const hashParams = new URLSearchParams(rawHash.startsWith('#') ? rawHash.slice(1) : rawHash);
        const authTicket = params.get('auth_ticket');
        const authError =
          params.get('auth_error') ||
          params.get('error_description') ||
          params.get('error') ||
          hashParams.get('error_description') ||
          hashParams.get('error');
        const errorCode = params.get('error_code') || hashParams.get('error_code') || '';
        const hasPkceCode = params.has('code');
        const hasRecoveryHash = hashParams.get('type') === 'recovery';
        const hasSupabaseHashCallback = /(?:^|[#&])(?:access_token|refresh_token|type=(?:recovery|signup|email|magiclink)|error)=/.test(
          rawHash
        );
        const hasSensitiveQueryParams =
          Boolean(authTicket) ||
          Boolean(authError) ||
          hasPkceCode ||
          params.has('auth_success') ||
          params.has('auth_provider');

        // Clean non-Supabase parameters immediately; keep ?code= intact until Supabase PKCE exchange runs
        if (hasSensitiveQueryParams && !hasPkceCode) {
          window.history.replaceState({}, document.title, window.location.pathname + (hasSupabaseHashCallback ? '' : rawHash));
        }

        if (authError) {
          if (hasPkceCode || rawHash) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
          const decodedError = decodeURIComponent(authError.replace(/\+/g, ' '));
          const isExpiredOrInvalidLink =
            errorCode === 'otp_expired' || /expired|invalid/i.test(decodedError);
          const friendlyError = isExpiredOrInvalidLink
            ? 'This password reset or verification link is invalid or has expired. Please request a new one.'
            : decodedError;
          if (isOnRecoveryRoute() || hasRecoveryHash || isExpiredOrInvalidLink) {
            setRecoveryError(friendlyError);
          }
          showToast(friendlyError, 'error');
          return;
        }

        // 1. Google OAuth single-use ticket exchange flow
        if (authTicket) {
          const exchangeResult = await apiClient.exchangeAuthTicket(authTicket);
          if (!exchangeResult.success || !exchangeResult.session) {
            showToast(exchangeResult.error || 'Authentication failed. Please try signing in again.', 'error');
            return;
          }
          await syncUserProfile(exchangeResult.session, 'google');
          return;
        }

        // 2. Discord / Supabase PKCE or email recovery callback flow (attach listener before URL session completes)
        if (hasPkceCode || hasSupabaseHashCallback) {
          const sb = await getSupabaseClient();
          attachSupabaseAuthListener(sb);
          const { data: supaSessionData, error: supaErr } = await sb.auth.getSession();
          if (hasPkceCode) {
            window.history.replaceState({}, document.title, window.location.pathname);
          }
          if (supaErr) {
            const msg = supaErr.message || 'Authentication link is invalid or has expired.';
            if (isOnRecoveryRoute() || hasRecoveryHash) {
              setRecoveryError(msg);
            }
            showToast(msg, 'error');
            return;
          }
          if (supaSessionData?.session) {
            const isRecoverySession = isOnRecoveryRoute() || hasRecoveryHash;
            if (isRecoverySession) {
              setRecoveryError(null);
              setPasswordRecoveryActive(true);
            }
            const callbackProvider =
              (supaSessionData.session.user?.app_metadata?.provider as AuthProvider) ||
              (hasPkceCode ? 'discord' : 'email');
            await syncUserProfile(
              supaSessionData.session,
              callbackProvider,
              !isRecoverySession && !hasSupabaseHashCallback,
              !isRecoverySession
            );
            return;
          } else if (isOnRecoveryRoute() || hasRecoveryHash) {
            setRecoveryError('This password reset link is invalid or has already been used. Please request a new reset link.');
            return;
          }
        }

        // 3. Application mount: strictly verify active session via backend before authenticating
        const restored = await emailAuth.restoreVerifiedSession();
        if (!isMounted) return;

        if (restored.status === 'authenticated') {
          applyVerifiedAuthSession(restored.meData, restored.fallbackProvider, {
            closeAuthModal: false,
          });
        } else {
          currentUserIdRef.current = null;
          void pushNotifications.syncAuthTransition(null);
          try {
            localStorage.removeItem(STORAGE_KEYS.user);
          } catch {}
          setUser(null);
        }
      } catch (err) {
        console.warn('[AppContext] Auth initialization error:', err);
        currentUserIdRef.current = null;
        if (isMounted) setUser(null);
      } finally {
        if (isMounted) setAuthInitializing(false);
      }
    };

    const ensureSupabaseAuthListener = async () => {
      if (!isMounted || listenerAttached) return;
      const sb = await getSupabaseClient();
      attachSupabaseAuthListener(sb);
    };
    ensureAuthListenerRef.current = ensureSupabaseAuthListener;

    const setupAuthAndRestore = async () => {
      await initializeAuth();
      if (!isMounted) return;

      // 4. Defer `@supabase/supabase-js` import unless a local session already exists
      if (hasStoredSupabaseSession() || apiClient.isAuthenticated()) {
        await ensureSupabaseAuthListener();
      }
    };

    void setupAuthAndRestore();

    return () => {
      isMounted = false;
      ensureAuthListenerRef.current = null;
      authUnsubscribe?.();
    };
  }, [applyVerifiedAuthSession, showToast]);

  // Load & attach Supabase listener lazily when user initiates sign-in or becomes authenticated
  useEffect(() => {
    if (authOpen || user) {
      void ensureAuthListenerRef.current?.();
    }
  }, [authOpen, user]);

  const signOut = useCallback(() => {
    const outgoingToken = apiClient.getAuthToken();
    apiClient.clearSession();
    currentUserIdRef.current = null;
    setPasswordRecoveryActive(false);
    setUser(null);
    showToast('Signed out');
    void pushNotifications
      .syncAuthTransition(null, outgoingToken)
      .catch(() => {})
      .finally(() => {
        signOutSupabase().catch(() => {});
        apiClient.logout(outgoingToken).catch(() => {});
      });
  }, [showToast]);

  const updateUserProfile = useCallback((patch: Partial<UserProfile>) => {
    setUser((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...patch };
      if (
        patch.avatarDecoration !== undefined ||
        patch.bannerEffect !== undefined ||
        patch.bannerUrl !== undefined ||
        patch.banner !== undefined ||
        patch.usernameGlow !== undefined ||
        patch.visibility !== undefined ||
        patch.accentColor !== undefined
      ) {
        try {
          const styleCacheKey = `7anime:custom_style:${prev.id}`;
          localStorage.setItem(
            styleCacheKey,
            JSON.stringify({
              avatarDecoration: updated.avatarDecoration,
              bannerEffect: updated.bannerEffect,
              bannerUrl: updated.bannerUrl || updated.banner,
              banner: updated.banner || updated.bannerUrl,
              usernameGlow: updated.usernameGlow,
              visibility: updated.visibility,
              accentColor: updated.accentColor,
            })
          );
        } catch {}
      }
      return updated;
    });

    if (apiClient.isAuthenticated()) {
      apiClient
        .updateProfile({
          username: patch.username,
          displayName: patch.username,
          avatarUrl: patch.avatar || undefined,
          bio: patch.bio,
          avatarDecoration: patch.avatarDecoration,
          bannerEffect: patch.bannerEffect,
          bannerUrl: (patch.bannerUrl || patch.banner) ? String(patch.bannerUrl || patch.banner) : undefined,
          banner: (patch.banner || patch.bannerUrl) ? String(patch.banner || patch.bannerUrl) : undefined,
          usernameGlow: patch.usernameGlow,
          visibility: patch.visibility,
          frameStyle: patch.frameStyle,
        })
        .catch((err) => {
          console.warn('[AppContext] Failed to sync profile update to backend:', err);
        });
    }
  }, []);

  const setAnimeStatus = useCallback(
    (routeId: string, status: WatchStatus) => {
      setLibrary((prev) => setWatchStatus(prev, routeId, status));
      showToast(`Saved to ${status.replace('_', ' ')}`);
    },
    [showToast]
  );

  const removeAnimeFromLibrary = useCallback(
    (routeId: string) => {
      setLibrary((prev) => removeFromLibrary(prev, routeId));
      showToast('Removed from library');
    },
    [showToast]
  );

  const toggleAnimeInFolder = useCallback((folderId: string, routeId: string) => {
    setLibrary((prev) => toggleFolderItem(prev, folderId, routeId));
  }, []);

  const addLibraryFolder = useCallback(
    (name: string, initialRouteId?: string) => {
      setLibrary((prev) => createFolder(prev, name, initialRouteId));
      showToast(`Folder "${name}" created`);
    },
    [showToast]
  );

  const logWatchProgress = useCallback(
    (
      routeId: string,
      episode: number,
      positionSec: number,
      durationSec: number,
      audioMode: 'sub' | 'dub'
    ) => {
      setLibrary((prev) =>
        recordWatchProgress(prev, { routeId, episode, positionSec, durationSec, audioMode })
      );
    },
    []
  );

  const toggleLikeAnime = useCallback((routeId: string) => {
    setLibrary((prev) => toggleTitleLike(prev, routeId));
  }, []);

  const clearHistory = useCallback(() => {
    setLibrary((prev) => ({ ...prev, history: [] }));
    showToast('Watch history cleared');
  }, [showToast]);

  const exportStorageJson = useCallback(() => {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        ...library,
      },
      null,
      2
    );
  }, [library]);

  const importBackupJson = useCallback(
    (raw: string) => {
      const parsed = parseImportedLibraryBackup(raw);
      if (!parsed) {
        showToast('Invalid backup file', 'error');
        return false;
      }
      setLibrary((prev) => ({
        ...prev,
        entries: { ...prev.entries, ...(parsed.entries ?? {}) },
        folders: parsed.folders ?? prev.folders,
        history: parsed.history ?? prev.history,
        likedIds: parsed.likedIds ?? prev.likedIds,
      }));
      showToast('Library imported');
      return true;
    },
    [showToast]
  );

  const resetDeviceData = useCallback(() => {
    setLibrary(INITIAL_LIBRARY_STATE);
    setThemePrefs(DEFAULT_THEME_PREFS);
    setContentPrefs(DEFAULT_CONTENT_PREFS);
    setPlayerPrefs(DEFAULT_PLAYER_PREFS);
    setCaptionPrefs(DEFAULT_CAPTION_PREFS);
    setRecentSearches([]);
    resetLocaleToAuto();
    setTimeZonePreference('auto');
    showToast('Device data reset');
  }, [resetLocaleToAuto, setTimeZonePreference, showToast]);

  const addRecentSearch = useCallback((q: string) => {
    const clean = q.trim();
    if (!clean) return;
    setRecentSearches((prev) => [clean, ...prev.filter((x) => x !== clean)].slice(0, 8));
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
  }, []);

  const createThread = useCallback(
    (title: string, category: ForumCategory, body: string) => {
      const thread: ForumThread = {
        id: String(Date.now()).slice(-4),
        title: title.trim(),
        preview: body.trim().slice(0, 140),
        body: body.trim(),
        category,
        author: user?.username ?? 'Guest',
        isVip: user?.isVip,
        startedAgo: 'Just now',
        replyCount: 0,
        lastReplyAuthor: user?.username ?? 'Guest',
        lastReplyAgo: 'Just now',
        replies: [],
      };
      setThreads((prev) => [thread, ...prev]);
      showToast('Thread posted');
      return thread;
    },
    [user, showToast]
  );

  const replyToThread = useCallback(
    (threadId: string, body: string) => {
      const trimmed = body.trim();
      if (!trimmed) return;
      setThreads((prev) =>
        prev.map((th) => {
          if (th.id !== threadId) return th;
          return {
            ...th,
            replyCount: th.replyCount + 1,
            lastReplyAuthor: user?.username ?? 'Guest',
            lastReplyAgo: 'Just now',
            replies: [
              ...th.replies,
              {
                id: `rep-${Date.now()}`,
                author: user?.username ?? 'Guest',
                isVip: user?.isVip,
                timeAgo: 'Just now',
                body: trimmed,
              },
            ],
          };
        })
      );
    },
    [user]
  );

  const createWatchRoom = useCallback(
    (opts: { name: string; routeId: string; hostName: string; isPublic: boolean; animeTitle?: string; poster?: string }) => {
      const code = Math.random().toString(36).substring(2, 10).toUpperCase();
      const animeTitle = opts.animeTitle || 'Anime Stream';
      const room: WatchRoom = {
        code,
        name: opts.name.trim() || `${opts.hostName.trim() || 'Guest'}'s room`,
        routeId: opts.routeId,
        animeTitle,
        poster: opts.poster || '/assets/posters/f382e8b3b01044cf55c0.webp',
        episode: 1,
        audioMode: 'sub',
        hostName: opts.hostName.trim() || user?.username || 'Guest',
        watchingCount: 1,
        isPlaying: false,
        isPublic: opts.isPublic,
        positionSec: 0,
        messages: [
          {
            id: `wm-${Date.now()}`,
            username: opts.hostName.trim() || 'Host',
            time: 'Just now',
            body: `Room created for ${animeTitle}. Share code ${code} to watch together!`,
          },
        ],
      };
      setWatchRooms((prev) => [room, ...prev]);
      return room;
    },
    [user]
  );

  const resetPlayerPrefs = useCallback(() => {
    setPlayerPrefs(DEFAULT_PLAYER_PREFS);
    showToast('Player preferences reset');
  }, [showToast]);

  const watchTimeMinutes = useMemo(() => computeWatchTimeMinutes(library), [library]);

  const dismissBackupBanner = useCallback(() => setBackupBannerDismissed(true), []);
  const localeEntry = useMemo(() => getLocaleEntry(locale), [locale]);
  const dir = useMemo(() => getLocaleDir(locale), [locale]);

  const value = useMemo<AppContextValue>(
    () => ({
      locale,
      localePreference,
      detectedLocaleLabel,
      localeEntry,
      locales: LOCALES,
      dir,
      setLocale,
      resetLocaleToAuto,
      timeZone,
      timeZonePreference,
      detectedTimeZone,
      setTimeZonePreference,
      t,
      themePrefs,
      setThemePrefs,
      contentPrefs,
      setContentPrefs,
      playerPrefs,
      setPlayerPrefs,
      captionPrefs,
      setCaptionPrefs,
      privacyPrefs,
      setPrivacyPrefs,
      discordPrefs,
      setDiscordPrefs,
      resetPlayerPrefs,
      user,
      authInitializing,
      applyVerifiedAuthSession,
      passwordRecoveryActive,
      recoveryError,
      clearPasswordRecovery,
      clearRecoveryError,
      signOut,
      updateUserProfile,
      library,
      setAnimeStatus,
      removeAnimeFromLibrary,
      toggleAnimeInFolder,
      addLibraryFolder,
      logWatchProgress,
      toggleLikeAnime,
      clearHistory,
      exportStorageJson,
      importBackupJson,
      resetDeviceData,
      watchTimeMinutes,
      recentSearches,
      addRecentSearch,
      clearRecentSearches,
      threads,
      createThread,
      replyToThread,
      watchRooms,
      createWatchRoom,
      searchOpen,
      setSearchOpen,
      authOpen,
      setAuthOpen,
      reportOpen,
      setReportOpen,
      requestAnimeOpen,
      setRequestAnimeOpen,
      backupBannerDismissed,
      dismissBackupBanner,
      showToast,
      toast,
    }),
    [
      locale,
      localePreference,
      detectedLocaleLabel,
      localeEntry,
      dir,
      setLocale,
      resetLocaleToAuto,
      timeZone,
      timeZonePreference,
      detectedTimeZone,
      setTimeZonePreference,
      t,
      themePrefs,
      contentPrefs,
      playerPrefs,
      setPlayerPrefs,
      captionPrefs,
      privacyPrefs,
      discordPrefs,
      resetPlayerPrefs,
      user,
      authInitializing,
      applyVerifiedAuthSession,
      passwordRecoveryActive,
      recoveryError,
      clearPasswordRecovery,
      clearRecoveryError,
      signOut,
      updateUserProfile,
      library,
      setAnimeStatus,
      removeAnimeFromLibrary,
      toggleAnimeInFolder,
      addLibraryFolder,
      logWatchProgress,
      toggleLikeAnime,
      clearHistory,
      exportStorageJson,
      importBackupJson,
      resetDeviceData,
      watchTimeMinutes,
      recentSearches,
      addRecentSearch,
      clearRecentSearches,
      threads,
      createThread,
      replyToThread,
      watchRooms,
      createWatchRoom,
      searchOpen,
      authOpen,
      reportOpen,
      requestAnimeOpen,
      backupBannerDismissed,
      dismissBackupBanner,
      showToast,
      toast,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
