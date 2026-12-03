import type {
  PushSubscriptionSummary,
  RegisterPushSubscriptionInput,
  VapidPublicKeyStatus,
} from '@7anime/shared';
import { apiClient } from './apiClient';

const BOUND_USER_STORAGE_KEY = '7anime:push-bound-user:v1';

export type BrowserNotificationPermissionState = NotificationPermission | 'unsupported';

export interface PushEnvironmentCapabilities {
  supported: boolean;
  secureContext: boolean;
  hasNotificationApi: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  isIos: boolean;
  isStandalonePwa: boolean;
  iosNeedsHomeScreenInstall: boolean;
  permission: BrowserNotificationPermissionState;
  platform: string;
  defaultDeviceLabel: string;
  unsupportedReason: string | null;
}

export interface BrowserPushStatusSnapshot {
  capabilities: PushEnvironmentCapabilities;
  signedIn: boolean;
  userId: string | null;
  serverConfig: VapidPublicKeyStatus | null;
  serverConfigError: string | null;
  browserSubscribed: boolean;
  thisDeviceRegistered: boolean;
  currentSubscriptionId: string | null;
  currentEndpointFingerprint: string | null;
  registeredDevices: PushSubscriptionSummary[];
}

export interface PushEnvironmentOverrides {
  location?: { protocol?: string; hostname?: string };
  navigator?: { userAgent?: string; platform?: string; maxTouchPoints?: number; standalone?: boolean };
  matchMedia?: (query: string) => { matches: boolean };
  hasNotificationApi?: boolean;
  hasServiceWorker?: boolean;
  hasPushManager?: boolean;
  permission?: BrowserNotificationPermissionState;
}

export function isSecureOriginForPush(loc?: { protocol?: string; hostname?: string }): boolean {
  const target = loc ?? (typeof window !== 'undefined' ? window.location : undefined);
  if (!target?.protocol) return false;
  if (target.protocol === 'https:') return true;
  const host = (target.hostname || '').toLowerCase();
  return (
    target.protocol === 'http:' &&
    (host === 'localhost' || host === '127.0.0.1' || host === '[::1]')
  );
}

/**
 * Converts a URL-safe base64 VAPID public key into the Uint8Array required by PushManager.subscribe().
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const cleaned = String(base64String || '').trim();
  if (!cleaned) {
    throw new Error('VAPID public key is empty.');
  }
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputBuffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(outputBuffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function detectPushCapabilities(
  overrides: PushEnvironmentOverrides = {}
): PushEnvironmentCapabilities {
  const nav = overrides.navigator ?? (typeof navigator !== 'undefined' ? (navigator as any) : {});
  const ua = String(nav.userAgent || '');
  const navPlatform = String(nav.platform || '');
  const maxTouchPoints = Number(nav.maxTouchPoints ?? 0);

  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && maxTouchPoints > 1) ||
    (/MacIntel/i.test(navPlatform) && maxTouchPoints > 1);

  const mediaStandalone =
    typeof overrides.matchMedia === 'function'
      ? Boolean(overrides.matchMedia('(display-mode: standalone)')?.matches)
      : typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? Boolean(window.matchMedia('(display-mode: standalone)')?.matches)
        : false;

  const isStandalonePwa = Boolean(nav.standalone === true || mediaStandalone);
  const secureContext = isSecureOriginForPush(overrides.location);

  const hasNotificationApi =
    overrides.hasNotificationApi ?? (typeof Notification !== 'undefined');
  const hasServiceWorker =
    overrides.hasServiceWorker ??
    (typeof navigator !== 'undefined' && 'serviceWorker' in navigator);
  const hasPushManager =
    overrides.hasPushManager ??
    (typeof window !== 'undefined' && 'PushManager' in window);

  const permission: BrowserNotificationPermissionState =
    overrides.permission ??
    (hasNotificationApi && typeof Notification !== 'undefined'
      ? Notification.permission
      : 'unsupported');

  const isAndroid = /Android/i.test(ua);
  const isWindows = /Windows/i.test(ua) || /Win/i.test(navPlatform);
  const isEdge = /Edg\//i.test(ua);
  const isChrome = /Chrome|CriOS/i.test(ua) && !isEdge;
  const isFirefox = /Firefox|FxiOS/i.test(ua);

  let platform = 'web';
  let defaultDeviceLabel = 'Web Browser';

  if (isIos) {
    platform = isStandalonePwa ? 'ios-pwa' : 'ios-safari';
    defaultDeviceLabel = isStandalonePwa ? 'iPhone / iPad PWA' : 'iOS Safari';
  } else if (isAndroid) {
    platform = isChrome ? 'android-chrome' : 'android-browser';
    defaultDeviceLabel = isChrome ? 'Android Chrome' : 'Android Browser';
  } else if (isWindows) {
    platform = isEdge ? 'windows-edge' : isChrome ? 'windows-chrome' : isFirefox ? 'windows-firefox' : 'windows-browser';
    defaultDeviceLabel = isEdge ? 'Windows Edge' : isChrome ? 'Windows Chrome' : isFirefox ? 'Windows Firefox' : 'Windows Browser';
  } else if (/Mac/i.test(ua)) {
    platform = isChrome ? 'macos-chrome' : 'macos-browser';
    defaultDeviceLabel = isChrome ? 'macOS Chrome' : 'macOS Browser';
  } else if (/Linux/i.test(ua)) {
    platform = isChrome ? 'linux-chrome' : 'linux-browser';
    defaultDeviceLabel = isChrome ? 'Linux Chrome' : 'Linux Browser';
  }

  const iosNeedsHomeScreenInstall = isIos && !isStandalonePwa;

  let unsupportedReason: string | null = null;
  if (!secureContext) {
    unsupportedReason = 'Browser push notifications require HTTPS (or localhost for development).';
  } else if (iosNeedsHomeScreenInstall) {
    unsupportedReason =
      'On iPhone and iPad, install 7Anime to your Home Screen (Share -> Add to Home Screen) to enable Web Push notifications.';
  } else if (!hasNotificationApi || !hasServiceWorker || !hasPushManager) {
    unsupportedReason = 'This browser does not support Web Push notifications (Service Worker / PushManager unavailable).';
  }

  const supported =
    secureContext &&
    !iosNeedsHomeScreenInstall &&
    hasNotificationApi &&
    hasServiceWorker &&
    hasPushManager;

  return {
    supported,
    secureContext,
    hasNotificationApi,
    hasServiceWorker,
    hasPushManager,
    isIos,
    isStandalonePwa,
    iosNeedsHomeScreenInstall,
    permission,
    platform,
    defaultDeviceLabel,
    unsupportedReason,
  };
}

export async function sha256Hex(value: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return value;
}

export interface PushClientAdapter {
  detectCapabilities: () => PushEnvironmentCapabilities;
  registerServiceWorker: () => Promise<ServiceWorkerRegistration>;
  getServiceWorkerRegistration: () => Promise<ServiceWorkerRegistration | null>;
  requestPermission: () => Promise<NotificationPermission>;
  hashEndpoint: (endpoint: string) => Promise<string>;
  getBoundUserId: () => string | null;
  setBoundUserId: (userId: string | null) => void;
  api: {
    getVapidPublicKeyStatus: () => Promise<VapidPublicKeyStatus>;
    listPushSubscriptions: (tokenOverride?: string | null) => Promise<PushSubscriptionSummary[]>;
    registerPushSubscription: (input: RegisterPushSubscriptionInput) => Promise<PushSubscriptionSummary>;
    deletePushSubscription: (id: string, tokenOverride?: string | null) => Promise<boolean>;
    sendTestPushNotification: () => Promise<{ success: boolean; message: string; sent: number }>;
  };
}

function defaultStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function defaultStorageSet(key: string, val: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (val === null) localStorage.removeItem(key);
    else localStorage.setItem(key, val);
  } catch {
    // Ignore storage errors
  }
}

export function createDefaultPushAdapter(): PushClientAdapter {
  return {
    detectCapabilities: () => detectPushCapabilities(),
    async registerServiceWorker(): Promise<ServiceWorkerRegistration> {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      if (typeof reg.update === 'function') {
        reg.update().catch(() => {});
      }
      if (navigator.serviceWorker.ready) {
        await navigator.serviceWorker.ready.catch(() => reg);
      }
      return reg;
    },
    async getServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
      if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
      const existing = await navigator.serviceWorker.getRegistration('/');
      return existing ?? null;
    },
    requestPermission: () => Notification.requestPermission(),
    hashEndpoint: sha256Hex,
    getBoundUserId: () => defaultStorageGet(BOUND_USER_STORAGE_KEY),
    setBoundUserId: (userId: string | null) => defaultStorageSet(BOUND_USER_STORAGE_KEY, userId),
    api: {
      getVapidPublicKeyStatus: () => apiClient.getVapidPublicKeyStatus(),
      listPushSubscriptions: (tokenOverride) => apiClient.listPushSubscriptions(tokenOverride),
      registerPushSubscription: (input) => apiClient.registerPushSubscription(input),
      deletePushSubscription: (id, tokenOverride) => apiClient.deletePushSubscription(id, tokenOverride),
      sendTestPushNotification: () => apiClient.sendTestPushNotification(),
    },
  };
}

function uint8ArraysEqual(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const viewA = new Uint8Array(a);
  if (viewA.length !== b.length) return false;
  for (let i = 0; i < viewA.length; i++) {
    if (viewA[i] !== b[i]) return false;
  }
  return true;
}

export class PushNotificationsManager {
  private readonly adapter: PushClientAdapter;
  private listeners = new Set<() => void>();

  constructor(adapter: PushClientAdapter = createDefaultPushAdapter()) {
    this.adapter = adapter;
  }

  public subscribeChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    }
  }

  /**
   * Checks current browser push capability, permission, server VAPID readiness,
   * and whether THIS browser is registered under `userId`.
   * NEVER triggers a browser permission prompt.
   */
  public async getStatusSnapshot(userId: string | null): Promise<BrowserPushStatusSnapshot> {
    const capabilities = this.adapter.detectCapabilities();
    if (!userId) {
      return {
        capabilities,
        signedIn: false,
        userId: null,
        serverConfig: null,
        serverConfigError: null,
        browserSubscribed: false,
        thisDeviceRegistered: false,
        currentSubscriptionId: null,
        currentEndpointFingerprint: null,
        registeredDevices: [],
      };
    }

    let serverConfig: VapidPublicKeyStatus | null = null;
    let serverConfigError: string | null = null;
    let registeredDevices: PushSubscriptionSummary[] = [];

    try {
      serverConfig = await this.adapter.api.getVapidPublicKeyStatus();
    } catch (err) {
      serverConfigError = err instanceof Error ? err.message : String(err);
    }

    if (!serverConfigError && serverConfig?.persistenceAvailable) {
      try {
        registeredDevices = await this.adapter.api.listPushSubscriptions();
      } catch {
        registeredDevices = [];
      }
    }

    let existingSub: PushSubscription | null = null;
    let currentEndpointFingerprint: string | null = null;
    if (capabilities.supported) {
      try {
        const reg = await this.adapter.getServiceWorkerRegistration();
        if (reg?.pushManager) {
          existingSub = await reg.pushManager.getSubscription();
          if (existingSub?.endpoint) {
            currentEndpointFingerprint = await this.adapter.hashEndpoint(existingSub.endpoint);
          }
        }
      } catch {
        existingSub = null;
      }
    }

    const matchingDevice = currentEndpointFingerprint
      ? registeredDevices.find((d) => d.endpointFingerprint === currentEndpointFingerprint && d.enabled) ?? null
      : null;

    return {
      capabilities,
      signedIn: true,
      userId,
      serverConfig,
      serverConfigError,
      browserSubscribed: Boolean(existingSub),
      thisDeviceRegistered: Boolean(matchingDevice),
      currentSubscriptionId: matchingDevice?.id ?? null,
      currentEndpointFingerprint,
      registeredDevices,
    };
  }

  /**
   * Explicit user-gesture enable flow:
   * - Requires authenticated `userId`.
   * - Registers SW, checks backend VAPID key, requests Notification permission if `default`,
   *   reuses an existing matching PushSubscription (or creates a new one), and stores it in Supabase.
   */
  public async enableForCurrentBrowser(
    userId: string | null,
    deviceLabelOverride?: string
  ): Promise<PushSubscriptionSummary> {
    if (!userId) {
      throw new Error('Sign in with your 7Anime account to enable background browser notifications.');
    }

    const capabilities = this.adapter.detectCapabilities();
    if (!capabilities.supported) {
      throw new Error(capabilities.unsupportedReason || 'Browser Web Push is unsupported on this device.');
    }

    if (capabilities.permission === 'denied') {
      throw new Error(
        'Notifications are blocked in your browser site settings. Allow notifications for 7Anime and try again.'
      );
    }

    const vapidStatus = await this.adapter.api.getVapidPublicKeyStatus();
    if (!vapidStatus.enabled || !vapidStatus.publicKey) {
      throw new Error(
        vapidStatus.unavailableReason || 'Background Web Push notifications are not configured on the server yet.'
      );
    }

    const finalPermission =
      capabilities.permission === 'granted'
        ? 'granted'
        : await this.adapter.requestPermission();

    if (finalPermission !== 'granted') {
      throw new Error('Browser notification permission was not granted.');
    }

    const reg = await this.adapter.registerServiceWorker();
    const applicationServerKey = urlBase64ToUint8Array(vapidStatus.publicKey);
    let subscription = await reg.pushManager.getSubscription();

    if (subscription) {
      const existingAppKey = subscription.options?.applicationServerKey;
      // Rotate only if VAPID public key changed on server
      if (existingAppKey && !uint8ArraysEqual(existingAppKey, applicationServerKey)) {
        await subscription.unsubscribe().catch(() => {});
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const serialized = typeof subscription.toJSON === 'function' ? subscription.toJSON() : null;
    const endpoint = serialized?.endpoint || subscription.endpoint;
    const p256dh = serialized?.keys?.p256dh;
    const auth = serialized?.keys?.auth;

    if (!endpoint || !p256dh || !auth) {
      throw new Error('Browser returned an incomplete PushSubscription payload.');
    }

    const summary = await this.adapter.api.registerPushSubscription({
      endpoint,
      keys: { p256dh, auth },
      platform: capabilities.platform,
      deviceLabel: deviceLabelOverride?.trim() || capabilities.defaultDeviceLabel,
    });

    this.adapter.setBoundUserId(userId);
    this.emitChange();
    return summary;
  }

  /**
   * Disables Web Push on this device for the active account and cleans up local browser subscription.
   */
  public async disableForCurrentBrowser(userId: string | null): Promise<void> {
    if (!userId) {
      throw new Error('Sign in required to manage device notification subscriptions.');
    }

    const reg = await this.adapter.getServiceWorkerRegistration().catch(() => null);
    const sub = reg?.pushManager ? await reg.pushManager.getSubscription().catch(() => null) : null;

    if (sub?.endpoint) {
      try {
        const fingerprint = await this.adapter.hashEndpoint(sub.endpoint);
        const devices = await this.adapter.api.listPushSubscriptions();
        const match = devices.find((d) => d.endpointFingerprint === fingerprint);
        if (match) {
          await this.adapter.api.deletePushSubscription(match.id);
        }
      } finally {
        await sub.unsubscribe().catch(() => {});
      }
    }

    this.adapter.setBoundUserId(null);
    this.emitChange();
  }

  public async removeDeviceById(userId: string | null, subscriptionId: string): Promise<void> {
    if (!userId) {
      throw new Error('Sign in required.');
    }
    const reg = await this.adapter.getServiceWorkerRegistration().catch(() => null);
    const currentSub = reg?.pushManager ? await reg.pushManager.getSubscription().catch(() => null) : null;
    const currentHash = currentSub?.endpoint ? await this.adapter.hashEndpoint(currentSub.endpoint) : null;

    let shouldUnsubscribeLocal = false;
    if (currentHash) {
      try {
        const devices = await this.adapter.api.listPushSubscriptions();
        shouldUnsubscribeLocal = devices.some(
          (d) => d.id === subscriptionId && d.endpointFingerprint === currentHash
        );
      } catch {
        // Proceed with delete call
      }
    }

    await this.adapter.api.deletePushSubscription(subscriptionId);
    if (shouldUnsubscribeLocal && currentSub) {
      await currentSub.unsubscribe().catch(() => {});
      this.adapter.setBoundUserId(null);
    }
    this.emitChange();
  }

  /**
   * Handles sign-out & account-switch isolation on shared browsers:
   * - On sign-out (`nextUserId === null`): removes current browser's server subscription (using
   *   `outgoingToken` before session clearance) and unsubscribes the browser PushSubscription.
   * - On account switch (`boundUserId !== nextUserId`): unsubscribes any leftover PushSubscription
   *   from the previous user without auto-binding it to the new account.
   */
  public async syncAuthTransition(
    nextUserId: string | null,
    outgoingToken?: string | null
  ): Promise<void> {
    const previousBoundUserId = this.adapter.getBoundUserId();

    if (!nextUserId) {
      const reg = await this.adapter.getServiceWorkerRegistration().catch(() => null);
      const sub = reg?.pushManager ? await reg.pushManager.getSubscription().catch(() => null) : null;
      if (sub?.endpoint && outgoingToken) {
        try {
          const fingerprint = await this.adapter.hashEndpoint(sub.endpoint);
          const devices = await this.adapter.api.listPushSubscriptions(outgoingToken).catch(() => []);
          const match = devices.find((d) => d.endpointFingerprint === fingerprint);
          if (match) {
            await this.adapter.api.deletePushSubscription(match.id, outgoingToken).catch(() => {});
          }
        } catch {
          // Non-fatal cleanup
        }
      }
      if (sub) {
        await sub.unsubscribe().catch(() => {});
      }
      this.adapter.setBoundUserId(null);
      this.emitChange();
      return;
    }

    // Account switched on the same browser: do NOT leak previous user's PushSubscription
    if (previousBoundUserId && previousBoundUserId !== nextUserId) {
      const reg = await this.adapter.getServiceWorkerRegistration().catch(() => null);
      const sub = reg?.pushManager ? await reg.pushManager.getSubscription().catch(() => null) : null;
      if (sub) {
        await sub.unsubscribe().catch(() => {});
      }
      this.adapter.setBoundUserId(null);
    }

    this.emitChange();
  }

  public async sendTestNotification(userId: string | null): Promise<{
    success: boolean;
    message: string;
    sent: number;
  }> {
    if (!userId) {
      throw new Error('Sign in with your 7Anime account to test browser notifications.');
    }
    return this.adapter.api.sendTestPushNotification();
  }
}

export const pushNotifications = new PushNotificationsManager();
