import crypto from 'node:crypto';
import type {
  PushSubscriptionSummary,
  WebPushNotificationPayload,
} from '@7anime/shared';

export type NotificationChannel = 'web_push';
export type NotificationDeliveryStatus = 'pending' | 'sent' | 'failed' | 'skipped_gone';

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  platform: string;
  userAgent: string | null;
  deviceLabel: string | null;
  enabled: boolean;
  enabledUpdatedAt: string;
  failCount: number;
  lastSuccessAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertPushSubscriptionInput {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  platform: string;
  userAgent?: string | null;
  deviceLabel?: string | null;
}

export interface NotificationDeliveryRecord {
  id: string;
  notificationId: string;
  userId: string;
  channel: NotificationChannel;
  targetId: string | null;
  dedupeKey: string;
  status: NotificationDeliveryStatus;
  attempts: number;
  claimCount: number;
  providerStatus: number | null;
  sentAt: string | null;
  nextAttemptAt: string;
  lockedUntil: string | null;
  lockedBy: string | null;
  lockToken: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClaimedWebPushDelivery {
  deliveryId: string;
  notificationId: string;
  userId: string;
  targetId: string | null;
  dedupeKey: string;
  attempts: number;
  claimCount: number;
  lockToken: string;
  lockedUntil: string;
  endpoint: string | null;
  p256dh: string | null;
  auth: string | null;
  subscriptionEnabled: boolean;
  anilistId: number;
  seasonNumber: number;
  episodeNumber: number;
  animeTitle: string;
  routeId: string;
  episodeTitle: string;
  posterUrl?: string;
  thumbnailUrl?: string;
  airingAt: number;
  availableAt: string;
  createdAt: string;
}

export interface PushPersistenceStatus {
  available: boolean;
  reason: string | null;
}

export interface IPushNotificationStore {
  checkPersistence(): Promise<PushPersistenceStatus>;
  upsertSubscription(input: UpsertPushSubscriptionInput): Promise<PushSubscriptionRecord>;
  listUserSubscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
  listEnabledUserSubscriptions(userId: string): Promise<PushSubscriptionRecord[]>;
  deleteUserSubscription(userId: string, subscriptionId: string): Promise<boolean>;
  disableSubscription(subscriptionId: string, errorMessage: string): Promise<void>;
  enqueueDeliveriesForNotification(notificationId: string): Promise<number>;
  reconcileRecentNotifications(lookbackHours?: number): Promise<number>;
  claimDueDeliveries(
    workerId: string,
    batchLimit: number,
    leaseSeconds: number,
    maxClaims?: number
  ): Promise<ClaimedWebPushDelivery[]>;
  renewDeliveryLease(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    leaseSeconds: number
  ): Promise<boolean>;
  markDeliverySent(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    subscriptionId: string | null,
    providerStatus: number,
    sentAtIso: string
  ): Promise<boolean>;
  markDeliveryRetry(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    providerStatus: number | null,
    errorMessage: string,
    nextAttemptAtIso: string,
    maxAttempts: number
  ): Promise<boolean>;
  markDeliveryFailed(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    providerStatus: number | null,
    errorMessage: string
  ): Promise<boolean>;
  markDeliverySkippedGone(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    subscriptionId: string | null,
    providerStatus: number,
    errorMessage: string
  ): Promise<boolean>;
}

export function makeWebPushDedupeKey(
  notificationId: string,
  subscriptionId: string,
  channel: NotificationChannel = 'web_push'
): string {
  return `${notificationId}:${channel}:${subscriptionId}`;
}

export function makeEpisodeNotificationTag(
  anilistId: number,
  seasonNumber: number,
  episodeNumber: number
): string {
  return `7anime-ep-${anilistId}-s${seasonNumber}-e${episodeNumber}`;
}

export function hashPushEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex');
}

export function toPushSubscriptionSummary(record: PushSubscriptionRecord): PushSubscriptionSummary {
  let endpointHost = 'push-service';
  try {
    endpointHost = new URL(record.endpoint).host;
  } catch {
    endpointHost = 'invalid-endpoint';
  }

  return {
    id: record.id,
    platform: record.platform,
    deviceLabel: record.deviceLabel,
    endpointHost,
    endpointFingerprint: hashPushEndpoint(record.endpoint),
    enabled: record.enabled,
    failCount: record.failCount,
    lastSuccessAt: record.lastSuccessAt,
    lastError: record.lastError,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export type WebPushSendOutcome =
  | { kind: 'sent'; statusCode: number }
  | { kind: 'gone'; statusCode: number; error: string }
  | { kind: 'permanent_error'; statusCode: number | null; error: string }
  | { kind: 'transient_error'; statusCode: number | null; error: string };

export interface IWebPushSender {
  isConfigured(): boolean;
  getPublicKey(): string | null;
  getUnavailableReason(): string | null;
  getRequestTimeoutMs?(): number;
  sendNotification(
    subscription: { endpoint: string; p256dh: string; auth: string },
    payload: WebPushNotificationPayload
  ): Promise<WebPushSendOutcome>;
}
