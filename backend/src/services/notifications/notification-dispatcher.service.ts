import crypto from 'node:crypto';
import type { EpisodeNotificationItem, WebPushNotificationPayload } from '@7anime/shared';
import { config } from '../../config/env.js';
import type {
  ClaimedWebPushDelivery,
  IPushNotificationStore,
  IWebPushSender,
} from './notification.types.js';
import { makeEpisodeNotificationTag } from './notification.types.js';
import { pushNotificationStore } from './push-notification.store.js';
import { sanitizePushText, webPushService } from './web-push.service.js';

export interface NotificationDispatcherOptions {
  store?: IPushNotificationStore;
  webPush?: IWebPushSender;
  workerId?: string;
  nowMs?: () => number;
  maxAttempts?: number;
  maxClaims?: number;
  baseRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  batchLimit?: number;
  concurrency?: number;
  leaseSeconds?: number;
  leaseRenewIntervalMs?: number;
  workerIntervalMs?: number;
  reconcileIntervalMs?: number;
  lookbackHours?: number;
}

export function buildEpisodePushPayload(item: ClaimedWebPushDelivery, nowMs: number): WebPushNotificationPayload {
  const cleanTitle = sanitizePushText(item.animeTitle, 'New Episode Available');
  const cleanEpisodeTitle = sanitizePushText(item.episodeTitle);
  const genericEpisodeLabel = `Episode ${item.episodeNumber}`;
  const body =
    cleanEpisodeTitle && cleanEpisodeTitle.toLowerCase() !== genericEpisodeLabel.toLowerCase()
      ? `${genericEpisodeLabel} available · ${cleanEpisodeTitle}`
      : `${genericEpisodeLabel} is now available to watch on 7Anime`;

  const candidateImage = item.thumbnailUrl || item.posterUrl;
  let safeImage: string | undefined;
  if (candidateImage) {
    try {
      const parsed = new URL(candidateImage);
      if (parsed.protocol === 'https:') {
        safeImage = parsed.toString();
      }
    } catch {
      // Omit invalid image URL
    }
  }

  const safeRouteId = encodeURIComponent(item.routeId);
  const safeEp = Math.max(1, Math.trunc(item.episodeNumber || 1));

  return {
    type: 'episode_available',
    notificationId: item.notificationId,
    tag: makeEpisodeNotificationTag(item.anilistId, item.seasonNumber, item.episodeNumber),
    title: cleanTitle,
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-badge-96.png',
    image: safeImage,
    url: `/anime/${safeRouteId}?ep=${safeEp}`,
    anilistId: item.anilistId,
    seasonNumber: item.seasonNumber,
    episodeNumber: item.episodeNumber,
    timestamp: nowMs,
  };
}

async function runBoundedPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;

  const runners = Array.from({ length: limit }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      await worker(items[idx]);
    }
  });

  await Promise.all(runners);
}

/**
 * Central post-commit Notification Dispatcher & Durable Delivery Worker.
 * - Integrates strictly AFTER `emitNotificationOnce()` returns `inserted === true`.
 * - Uses unique per-claim `lockToken` fencing + lease renewal + conditional completion updates.
 * - Increments retry `attempts` strictly upon actual provider invocation rather than at claim time.
 */
export class NotificationDispatcherService {
  private readonly store: IPushNotificationStore;
  private readonly webPush: IWebPushSender;
  private readonly nowMs: () => number;
  private readonly maxAttempts: number;
  private readonly maxClaims: number;
  private readonly baseRetryDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly batchLimit: number;
  private readonly concurrency: number;
  private readonly leaseSeconds: number;
  private readonly leaseRenewIntervalMs: number;
  private readonly workerIntervalMs: number;
  private readonly reconcileIntervalMs: number;
  private readonly lookbackHours: number;

  private workerTimer: ReturnType<typeof setInterval> | null = null;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private immediateDrainScheduled = false;
  private isDraining = false;
  private drainRequestedAgain = false;
  private readonly workerId: string;

  constructor(options: NotificationDispatcherOptions = {}) {
    this.store = options.store ?? pushNotificationStore;
    this.webPush = options.webPush ?? webPushService;
    this.workerId = options.workerId ?? `push-${crypto.randomUUID().slice(0, 8)}`;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.maxAttempts = options.maxAttempts ?? 5;
    this.maxClaims = options.maxClaims ?? Math.max(20, this.maxAttempts * 4);
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? 30_000;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 15 * 60_000;
    this.batchLimit = options.batchLimit ?? 25;
    this.concurrency = options.concurrency ?? 5;

    const providerTimeoutMs = this.webPush.getRequestTimeoutMs?.() ?? 15_000;
    const minSafeLeaseSec = Math.ceil((providerTimeoutMs * 2) / 1000) + 10;
    this.leaseSeconds =
      options.leaseSeconds !== undefined ? Math.max(1, options.leaseSeconds) : Math.max(60, minSafeLeaseSec);
    this.leaseRenewIntervalMs =
      options.leaseRenewIntervalMs ?? Math.max(50, Math.floor(this.leaseSeconds * 400));

    this.workerIntervalMs = options.workerIntervalMs ?? 15_000;
    this.reconcileIntervalMs = options.reconcileIntervalMs ?? 5 * 60_000;
    this.lookbackHours = options.lookbackHours ?? 24;
  }

  public start(): void {
    if (config.nodeEnv === 'test' || this.workerTimer) {
      return;
    }

    this.webPush.getUnavailableReason();
    void this.runStartupRecovery();

    this.workerTimer = setInterval(() => {
      void this.drainPendingDeliveries();
    }, this.workerIntervalMs);
    this.workerTimer.unref();

    this.reconcileTimer = setInterval(() => {
      void this.reconcileAndDrain();
    }, this.reconcileIntervalMs);
    this.reconcileTimer.unref();
  }

  public stop(): void {
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }

  private async runStartupRecovery(): Promise<void> {
    try {
      const persistence = await this.store.checkPersistence();
      if (!persistence.available || !this.webPush.isConfigured()) {
        return;
      }
      await this.reconcileAndDrain();
    } catch (err) {
      console.warn(
        '[NotificationDispatcher] Startup recovery warning:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  /**
   * Hooks into `EpisodeSyncService.processClaimedJob()` strictly when `emitNotificationOnce`
   * newly inserted the canonical episode notification (`inserted === true`).
   * Never throws and never awaits outbound HTTP Web Push requests.
   */
  public async onEpisodeNotificationInserted(
    notification: EpisodeNotificationItem
  ): Promise<{ enqueued: number }> {
    try {
      if (!this.webPush.isConfigured()) {
        this.webPush.getUnavailableReason();
        return { enqueued: 0 };
      }

      const persistence = await this.store.checkPersistence();
      if (!persistence.available) {
        return { enqueued: 0 };
      }

      // DB AFTER INSERT trigger already snapshots on commit; calling enqueue here ensures
      // both trigger-enabled and non-trigger DBs snapshot idempotently and wakes the worker.
      const enqueued = await this.store.enqueueDeliveriesForNotification(notification.id);
      this.scheduleImmediateDrain();
      return { enqueued };
    } catch (err) {
      console.warn(
        '[NotificationDispatcher] Enqueue failure (episode sync unaffected):',
        err instanceof Error ? err.message : String(err)
      );
      return { enqueued: 0 };
    }
  }

  public async reconcileAndDrain(): Promise<{ reconciled: number; processed: number }> {
    try {
      if (!this.webPush.isConfigured()) {
        return { reconciled: 0, processed: 0 };
      }
      const persistence = await this.store.checkPersistence();
      if (!persistence.available) {
        return { reconciled: 0, processed: 0 };
      }

      const reconciled = await this.store.reconcileRecentNotifications(this.lookbackHours);
      const drainRes = await this.drainPendingDeliveries();
      return { reconciled, processed: drainRes.processed };
    } catch (err) {
      console.warn(
        '[NotificationDispatcher] Reconcile warning:',
        err instanceof Error ? err.message : String(err)
      );
      return { reconciled: 0, processed: 0 };
    }
  }

  private scheduleImmediateDrain(): void {
    if (this.immediateDrainScheduled) return;
    this.immediateDrainScheduled = true;
    setImmediate(() => {
      this.immediateDrainScheduled = false;
      void this.drainPendingDeliveries();
    });
  }

  public async drainPendingDeliveries(): Promise<{
    processed: number;
    sent: number;
    retried: number;
    failed: number;
    skippedGone: number;
    leaseLost: number;
  }> {
    const totals = {
      processed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      skippedGone: 0,
      leaseLost: 0,
    };

    if (!this.webPush.isConfigured()) {
      return totals;
    }

    if (this.isDraining) {
      this.drainRequestedAgain = true;
      return totals;
    }

    const persistence = await this.store.checkPersistence();
    if (!persistence.available) {
      return totals;
    }

    this.isDraining = true;
    try {
      const maxBatches = 10;
      for (let batchIdx = 0; batchIdx < maxBatches; batchIdx++) {
        this.drainRequestedAgain = false;
        const claimed = await this.store.claimDueDeliveries(
          this.workerId,
          this.batchLimit,
          this.leaseSeconds,
          this.maxClaims
        );
        if (claimed.length === 0) {
          if (!this.drainRequestedAgain) break;
          continue;
        }

        await runBoundedPool(claimed, this.concurrency, async (item) => {
          totals.processed += 1;
          const result = await this.deliverClaimedItem(item);
          if (result === 'sent') totals.sent += 1;
          else if (result === 'retried') totals.retried += 1;
          else if (result === 'failed') totals.failed += 1;
          else if (result === 'skipped_gone') totals.skippedGone += 1;
          else if (result === 'lease_lost') totals.leaseLost += 1;
        });

        if (claimed.length < this.batchLimit && !this.drainRequestedAgain) {
          break;
        }
      }
      return totals;
    } catch (err) {
      console.warn(
        '[NotificationDispatcher] Worker drain warning:',
        err instanceof Error ? err.message : String(err)
      );
      return totals;
    } finally {
      this.isDraining = false;
      if (this.drainRequestedAgain) {
        this.drainRequestedAgain = false;
        this.scheduleImmediateDrain();
      }
    }
  }

  private async deliverClaimedItem(
    item: ClaimedWebPushDelivery
  ): Promise<'sent' | 'retried' | 'failed' | 'skipped_gone' | 'lease_lost'> {
    if (!item.subscriptionEnabled || !item.endpoint || !item.p256dh || !item.auth) {
      const updated = await this.store.markDeliverySkippedGone(
        item.deliveryId,
        this.workerId,
        item.lockToken,
        item.targetId,
        410,
        'Push subscription unavailable or already disabled.'
      );
      if (!updated) {
        console.warn(`[NotificationDispatcher] Ownership lost marking skipped_gone for ${item.deliveryId}.`);
      }
      return updated ? 'skipped_gone' : 'lease_lost';
    }

    // Ensure adequate lease headroom prior to issuing external HTTP call
    const lockedUntilMs = Date.parse(item.lockedUntil);
    const minHeadroomMs = Math.min(2_000, Math.floor(this.leaseSeconds * 200));
    if (!Number.isFinite(lockedUntilMs) || this.nowMs() >= lockedUntilMs - minHeadroomMs) {
      const renewed = await this.store
        .renewDeliveryLease(item.deliveryId, this.workerId, item.lockToken, this.leaseSeconds)
        .catch(() => false);
      if (!renewed) {
        console.warn(`[NotificationDispatcher] Lease headroom check failed for ${item.deliveryId}; aborting send.`);
        return 'lease_lost';
      }
    }

    let ownershipLost = false;
    const heartbeatTimer = setInterval(() => {
      void this.store
        .renewDeliveryLease(item.deliveryId, this.workerId, item.lockToken, this.leaseSeconds)
        .then((ok) => {
          if (!ok) {
            ownershipLost = true;
          }
        })
        .catch(() => {});
    }, this.leaseRenewIntervalMs);
    heartbeatTimer.unref?.();

    let outcome;
    try {
      const payload = buildEpisodePushPayload(item, this.nowMs());
      outcome = await this.webPush.sendNotification(
        {
          endpoint: item.endpoint,
          p256dh: item.p256dh,
          auth: item.auth,
        },
        payload
      );
    } finally {
      clearInterval(heartbeatTimer);
    }

    if (ownershipLost) {
      console.warn(`[NotificationDispatcher] Lease lost in-flight for ${item.deliveryId}; skipping state update.`);
      return 'lease_lost';
    }

    if (outcome.kind === 'sent') {
      const ok = await this.store.markDeliverySent(
        item.deliveryId,
        this.workerId,
        item.lockToken,
        item.targetId,
        outcome.statusCode,
        new Date(this.nowMs()).toISOString()
      );
      if (!ok) {
        console.warn(`[NotificationDispatcher] Ownership lost completing SENT for ${item.deliveryId}.`);
      }
      return ok ? 'sent' : 'lease_lost';
    }

    if (outcome.kind === 'gone') {
      const ok = await this.store.markDeliverySkippedGone(
        item.deliveryId,
        this.workerId,
        item.lockToken,
        item.targetId,
        outcome.statusCode,
        outcome.error
      );
      if (!ok) {
        console.warn(`[NotificationDispatcher] Ownership lost completing GONE for ${item.deliveryId}.`);
      }
      return ok ? 'skipped_gone' : 'lease_lost';
    }

    const attemptNumberAfterSend = item.attempts + 1;
    if (outcome.kind === 'permanent_error' || attemptNumberAfterSend >= this.maxAttempts) {
      const ok = await this.store.markDeliveryFailed(
        item.deliveryId,
        this.workerId,
        item.lockToken,
        outcome.statusCode,
        outcome.error
      );
      if (!ok) {
        console.warn(`[NotificationDispatcher] Ownership lost completing FAILED for ${item.deliveryId}.`);
      }
      return ok ? 'failed' : 'lease_lost';
    }

    const delayMs = Math.min(
      this.maxRetryDelayMs,
      this.baseRetryDelayMs * 2 ** Math.max(0, attemptNumberAfterSend - 1)
    );
    const nextAttemptAtIso = new Date(this.nowMs() + delayMs).toISOString();
    const ok = await this.store.markDeliveryRetry(
      item.deliveryId,
      this.workerId,
      item.lockToken,
      outcome.statusCode,
      outcome.error,
      nextAttemptAtIso,
      this.maxAttempts
    );
    if (!ok) {
      console.warn(`[NotificationDispatcher] Ownership lost scheduling RETRY for ${item.deliveryId}.`);
    }
    return ok ? 'retried' : 'lease_lost';
  }

  /**
   * Sends a user-initiated test push strictly to the authenticated caller's active devices.
   * Never touches `episode_notifications` or `anime_sync_schedules`.
   */
  public async sendTestPushForUser(userId: string): Promise<{
    sent: number;
    gone: number;
    failed: number;
    totalDevices: number;
  }> {
    const subs = await this.store.listEnabledUserSubscriptions(userId);
    if (subs.length === 0) {
      return { sent: 0, gone: 0, failed: 0, totalDevices: 0 };
    }

    let sent = 0;
    let gone = 0;
    let failed = 0;
    const now = this.nowMs();

    const payload: WebPushNotificationPayload = {
      type: 'test_notification',
      notificationId: `test-${crypto.randomUUID()}`,
      tag: `7anime-test-${userId.slice(0, 8)}`,
      title: '7Anime Notifications Active',
      body: 'Browser push alerts are working for new episodes of your followed anime.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-badge-96.png',
      url: '/settings#settings-notifications',
      timestamp: now,
    };

    await runBoundedPool(subs, this.concurrency, async (sub) => {
      const outcome = await this.webPush.sendNotification(
        { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
        payload
      );
      if (outcome.kind === 'sent') {
        sent += 1;
      } else if (outcome.kind === 'gone') {
        gone += 1;
        await this.disableExpiredTestSubscription(sub.id, outcome.error);
      } else {
        failed += 1;
      }
    });

    return {
      sent,
      gone,
      failed,
      totalDevices: subs.length,
    };
  }

  private async disableExpiredTestSubscription(subscriptionId: string, errorMessage: string): Promise<void> {
    try {
      await this.store.disableSubscription(subscriptionId, errorMessage);
    } catch {
      // Non-fatal
    }
  }
}

export const notificationDispatcher = new NotificationDispatcherService();
