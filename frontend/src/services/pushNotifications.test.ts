import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  detectPushCapabilities,
  PushNotificationsManager,
  sha256Hex,
  urlBase64ToUint8Array,
  type PushClientAdapter,
  type PushEnvironmentCapabilities,
} from './pushNotifications.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SW_PATH = path.resolve(__dirname, '../../public/sw.js');

const SAMPLE_VAPID_PUB = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 5)]).toString('base64url');
const SAMPLE_P256DH = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 9)]).toString('base64url');
const SAMPLE_AUTH = Buffer.alloc(16, 2).toString('base64url');

function makeCapabilities(overrides: Partial<PushEnvironmentCapabilities> = {}): PushEnvironmentCapabilities {
  return {
    supported: true,
    secureContext: true,
    hasNotificationApi: true,
    hasServiceWorker: true,
    hasPushManager: true,
    isIos: false,
    isStandalonePwa: false,
    iosNeedsHomeScreenInstall: false,
    permission: 'default',
    platform: 'windows-chrome',
    defaultDeviceLabel: 'Windows Chrome',
    unsupportedReason: null,
    ...overrides,
  };
}

function makeFakeSubscription(endpoint: string, applicationServerKey?: Uint8Array) {
  let unsubscribed = false;
  return {
    get endpoint() {
      return endpoint;
    },
    options: {
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey ? applicationServerKey.buffer.slice(0) : null,
    },
    toJSON() {
      return {
        endpoint,
        keys: {
          p256dh: SAMPLE_P256DH,
          auth: SAMPLE_AUTH,
        },
      };
    },
    async unsubscribe() {
      unsubscribed = true;
      return true;
    },
    isUnsubscribed() {
      return unsubscribed;
    },
  };
}

function makeMockAdapter(opts: {
  capabilities?: PushEnvironmentCapabilities;
  existingSub?: ReturnType<typeof makeFakeSubscription> | null;
  boundUserId?: string | null;
  permissionResult?: NotificationPermission;
} = {}) {
  let permissionCalls = 0;
  let subscribeCalls = 0;
  let boundUserId = opts.boundUserId ?? null;
  let activeSub = opts.existingSub ?? null;
  const serverSubs: any[] = [];
  const deleteCalls: Array<{ id: string; tokenOverride?: string | null }> = [];
  let vapidEnabled = true;

  const registration = {
    pushManager: {
      async getSubscription() {
        return activeSub;
      },
      async subscribe({ applicationServerKey }: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) {
        subscribeCalls += 1;
        activeSub = makeFakeSubscription('https://fcm.googleapis.com/fcm/send/new-device', applicationServerKey);
        return activeSub;
      },
    },
  } as unknown as ServiceWorkerRegistration;

  const adapter: PushClientAdapter = {
    detectCapabilities: () => opts.capabilities ?? makeCapabilities(),
    async registerServiceWorker() {
      return registration;
    },
    async getServiceWorkerRegistration() {
      return registration;
    },
    async requestPermission() {
      permissionCalls += 1;
      return opts.permissionResult ?? 'granted';
    },
    hashEndpoint: sha256Hex,
    getBoundUserId: () => boundUserId,
    setBoundUserId: (id) => {
      boundUserId = id;
    },
    api: {
      async getVapidPublicKeyStatus() {
        return {
          enabled: vapidEnabled,
          vapidConfigured: vapidEnabled,
          persistenceAvailable: true,
          publicKey: vapidEnabled ? SAMPLE_VAPID_PUB : null,
          unavailableReason: vapidEnabled ? null : 'VAPID not configured',
        };
      },
      async listPushSubscriptions() {
        return [...serverSubs];
      },
      async registerPushSubscription(input) {
        const fp = await sha256Hex(input.endpoint);
        const created = {
          id: '11111111-1111-4111-8111-111111111111',
          platform: input.platform || 'windows-chrome',
          deviceLabel: input.deviceLabel || 'Windows Chrome',
          endpointHost: new URL(input.endpoint).host,
          endpointFingerprint: fp,
          enabled: true,
          failCount: 0,
          lastSuccessAt: null,
          lastError: null,
          createdAt: '2026-12-03T05:00:00.000Z',
          updatedAt: '2026-12-03T05:00:00.000Z',
        };
        serverSubs.splice(0, serverSubs.length, created);
        return created;
      },
      async deletePushSubscription(id, tokenOverride) {
        deleteCalls.push({ id, tokenOverride });
        const idx = serverSubs.findIndex((s) => s.id === id);
        if (idx >= 0) {
          serverSubs.splice(idx, 1);
          return true;
        }
        return false;
      },
      async sendTestPushNotification() {
        return { success: true, message: 'Sent', sent: 1 };
      },
    },
  };

  return {
    adapter,
    serverSubs,
    deleteCalls,
    getPermissionCalls: () => permissionCalls,
    getSubscribeCalls: () => subscribeCalls,
    getBoundUserId: () => boundUserId,
    setVapidEnabled: (v: boolean) => {
      vapidEnabled = v;
    },
    setActiveSub: (s: ReturnType<typeof makeFakeSubscription> | null) => {
      activeSub = s;
    },
  };
}

test('1. Permission is NEVER requested passively; only after explicit user interaction', async () => {
  const mock = makeMockAdapter();
  const manager = new PushNotificationsManager(mock.adapter);

  const status = await manager.getStatusSnapshot('user-1');
  assert.equal(status.signedIn, true);
  assert.equal(mock.getPermissionCalls(), 0, 'Status check must never request browser permission');

  await manager.syncAuthTransition('user-1');
  assert.equal(mock.getPermissionCalls(), 0, 'Auth sync must never request browser permission');

  await manager.enableForCurrentBrowser('user-1');
  assert.equal(mock.getPermissionCalls(), 1, 'Explicit enable should request permission once');
  assert.equal(mock.serverSubs.length, 1);
});

test('2. Unsupported browsers & iOS Safari non-standalone tabs receive graceful fallback', () => {
  const insecure = detectPushCapabilities({
    location: { protocol: 'http:', hostname: 'example.com' },
    hasNotificationApi: true,
    hasServiceWorker: true,
    hasPushManager: true,
  });
  assert.equal(insecure.supported, false);
  assert.match(insecure.unsupportedReason || '', /HTTPS/i);

  const iosBrowserTab = detectPushCapabilities({
    location: { protocol: 'https:', hostname: '7anime-new.vercel.app' },
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15',
      standalone: false,
    },
    matchMedia: () => ({ matches: false }),
    hasNotificationApi: false,
    hasServiceWorker: true,
    hasPushManager: false,
  });
  assert.equal(iosBrowserTab.isIos, true);
  assert.equal(iosBrowserTab.iosNeedsHomeScreenInstall, true);
  assert.equal(iosBrowserTab.supported, false);
  assert.match(iosBrowserTab.unsupportedReason || '', /Home Screen/i);

  const iosStandalone = detectPushCapabilities({
    location: { protocol: 'https:', hostname: '7anime-new.vercel.app' },
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15',
      standalone: true,
    },
    matchMedia: () => ({ matches: true }),
    hasNotificationApi: true,
    hasServiceWorker: true,
    hasPushManager: true,
    permission: 'default',
  });
  assert.equal(iosStandalone.isIos, true);
  assert.equal(iosStandalone.isStandalonePwa, true);
  assert.equal(iosStandalone.supported, true);
  assert.equal(iosStandalone.platform, 'ios-pwa');
});

test('3. Existing matching PushSubscription is reused without calling pushManager.subscribe again', async () => {
  const appKey = urlBase64ToUint8Array(SAMPLE_VAPID_PUB);
  const existing = makeFakeSubscription('https://fcm.googleapis.com/fcm/send/existing', appKey);
  const mock = makeMockAdapter({
    capabilities: makeCapabilities({ permission: 'granted' }),
    existingSub: existing,
  });
  const manager = new PushNotificationsManager(mock.adapter);

  const summary = await manager.enableForCurrentBrowser('user-1');
  assert.equal(mock.getSubscribeCalls(), 0, 'Must reuse existing subscription');
  assert.equal(mock.getPermissionCalls(), 0, 'Must not re-prompt when permission already granted');
  assert.equal(summary.endpointHost, 'fcm.googleapis.com');
});

test('4. Registration errors (signed out, denied permission, missing server VAPID) fail cleanly', async () => {
  const mock = makeMockAdapter();
  const manager = new PushNotificationsManager(mock.adapter);

  await assert.rejects(() => manager.enableForCurrentBrowser(null), /Sign in/i);

  mock.setVapidEnabled(false);
  await assert.rejects(() => manager.enableForCurrentBrowser('user-1'), /not configured/i);

  mock.setVapidEnabled(true);
  const deniedMock = makeMockAdapter({
    capabilities: makeCapabilities({ permission: 'denied' }),
  });
  const deniedMgr = new PushNotificationsManager(deniedMock.adapter);
  await assert.rejects(() => deniedMgr.enableForCurrentBrowser('user-1'), /blocked/i);
});

test('5-6. Service Worker sw.js handles push payloads and rejects external/unsafe redirect URLs', async () => {
  const swSource = await fs.readFile(SW_PATH, 'utf8');
  const listeners = new Map<string, (event: any) => void>();
  const shownNotifications: Array<{ title: string; options: any }> = [];
  const openedWindows: string[] = [];
  const focusedClients: Array<{ navigatedTo: string | null }> = [];
  let closed = false;

  const sandbox: any = {
    URL,
    Date,
    self: null,
    location: { origin: 'https://7anime-new.vercel.app' },
    addEventListener(type: string, handler: (e: any) => void) {
      listeners.set(type, handler);
    },
    registration: {
      async showNotification(title: string, options: any) {
        shownNotifications.push({ title, options });
      },
    },
    clients: {
      async matchAll() {
        return focusedClients.length === 0 ? [] : [];
      },
      async openWindow(url: string) {
        openedWindows.push(url);
      },
      async claim() {},
    },
  };
  sandbox.self = sandbox;

  vm.runInNewContext(swSource, sandbox);

  const swHelpers = sandbox.__SEVENANIME_SW__;
  assert.equal(
    swHelpers.sanitizeNotificationPath('/anime/frieren-154587?ep=28', 'https://7anime-new.vercel.app'),
    '/anime/frieren-154587?ep=28'
  );
  // Unsafe redirect targets must fall back to '/'
  for (const unsafe of [
    'https://evil.example.com/login',
    '//evil.example.com/steal',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '/\\evil.example.com',
  ]) {
    assert.equal(
      swHelpers.sanitizeNotificationPath(unsafe, 'https://7anime-new.vercel.app'),
      '/',
      `Expected unsafe URL "${unsafe}" to sanitize to "/"`
    );
  }

  // Test real 'push' listener with malformed JSON and valid JSON
  const pushHandler = listeners.get('push')!;
  const waitPromises: Promise<unknown>[] = [];
  pushHandler({
    data: {
      json() {
        return {
          title: 'Frieren',
          body: 'Episode 28 is now available',
          tag: '7anime-ep-154587-s1-e28',
          url: '/anime/frieren-154587?ep=28',
        };
      },
    },
    waitUntil(p: Promise<unknown>) {
      waitPromises.push(p);
    },
  });
  await Promise.all(waitPromises);
  assert.equal(shownNotifications.length, 1);
  assert.equal(shownNotifications[0].options.tag, '7anime-ep-154587-s1-e28');
  assert.equal(shownNotifications[0].options.renotify, false);
  assert.equal(shownNotifications[0].options.data.url, '/anime/frieren-154587?ep=28');

  // Test notificationclick navigates to validated URL
  const clickHandler = listeners.get('notificationclick')!;
  const clickPromises: Promise<unknown>[] = [];
  clickHandler({
    notification: {
      data: { url: '/anime/frieren-154587?ep=28' },
      close() {
        closed = true;
      },
    },
    waitUntil(p: Promise<unknown>) {
      clickPromises.push(p);
    },
  });
  await Promise.all(clickPromises);
  assert.equal(closed, true);
  assert.deepEqual(openedWindows, ['https://7anime-new.vercel.app/anime/frieren-154587?ep=28']);

  // External malicious URL in notificationclick must open root origin instead
  const badClickPromises: Promise<unknown>[] = [];
  clickHandler({
    notification: {
      data: { url: 'https://phish.attacker.tld/steal' },
      close() {},
    },
    waitUntil(p: Promise<unknown>) {
      badClickPromises.push(p);
    },
  });
  await Promise.all(badClickPromises);
  assert.equal(openedWindows[1], 'https://7anime-new.vercel.app/');
});

test('7. Sign-out and account switching detach subscriptions without leaking between users', async () => {
  const appKey = urlBase64ToUint8Array(SAMPLE_VAPID_PUB);
  const sub = makeFakeSubscription('https://fcm.googleapis.com/fcm/send/shared-browser', appKey);
  const mock = makeMockAdapter({
    capabilities: makeCapabilities({ permission: 'granted' }),
    existingSub: sub,
    boundUserId: null,
  });
  const manager = new PushNotificationsManager(mock.adapter);

  // User A enables browser notifications
  await manager.enableForCurrentBrowser('user-a');
  assert.equal(mock.getBoundUserId(), 'user-a');
  assert.equal(mock.serverSubs.length, 1);

  // User A signs out -> server row deleted using outgoing token + browser unsubscribed
  await manager.syncAuthTransition(null, 'jwt-user-a');
  assert.equal(mock.deleteCalls.length, 1);
  assert.equal(mock.deleteCalls[0].tokenOverride, 'jwt-user-a');
  assert.equal(mock.serverSubs.length, 0);
  assert.equal(sub.isUnsubscribed(), true);
  assert.equal(mock.getBoundUserId(), null);

  // Also test direct account switch (User A -> User B without prior sign-out cleanup)
  const leftoverSub = makeFakeSubscription('https://fcm.googleapis.com/fcm/send/leftover-a', appKey);
  mock.setActiveSub(leftoverSub);
  mock.adapter.setBoundUserId('user-a');

  await manager.syncAuthTransition('user-b');
  assert.equal(leftoverSub.isUnsubscribed(), true, 'Account switch must unsubscribe previous user PushSubscription');
  assert.equal(mock.getBoundUserId(), null);
});
