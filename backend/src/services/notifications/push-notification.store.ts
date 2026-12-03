import type { SupabaseClient } from '@supabase/supabase-js';
import { config } from '../../config/env.js';
import { supabaseService } from '../supabase/supabase.service.js';
import type {
  ClaimedWebPushDelivery,
  IPushNotificationStore,
  PushPersistenceStatus,
  PushSubscriptionRecord,
  UpsertPushSubscriptionInput,
} from './notification.types.js';

function mapPushSubscriptionRow(row: any): PushSubscriptionRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    endpoint: String(row.endpoint),
    p256dh: String(row.p256dh),
    auth: String(row.auth),
    platform: String(row.platform || 'web'),
    userAgent: row.user_agent ? String(row.user_agent) : null,
    deviceLabel: row.device_label ? String(row.device_label) : null,
    enabled: Boolean(row.enabled),
    enabledUpdatedAt: String(row.enabled_updated_at ?? row.updated_at ?? row.created_at),
    failCount: Number(row.fail_count ?? 0),
    lastSuccessAt: row.last_success_at ? String(row.last_success_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapClaimedDeliveryRow(row: any): ClaimedWebPushDelivery {
  return {
    deliveryId: String(row.delivery_id),
    notificationId: String(row.notification_id),
    userId: String(row.user_id),
    targetId: row.target_id ? String(row.target_id) : null,
    dedupeKey: String(row.dedupe_key),
    attempts: Number(row.attempts ?? 0),
    claimCount: Number(row.claim_count ?? 1),
    lockToken: String(row.lock_token),
    lockedUntil: String(row.locked_until),
    endpoint: row.endpoint ? String(row.endpoint) : null,
    p256dh: row.p256dh ? String(row.p256dh) : null,
    auth: row.auth ? String(row.auth) : null,
    subscriptionEnabled: Boolean(row.subscription_enabled),
    anilistId: Number(row.anilist_id),
    seasonNumber: Number(row.season_number ?? 1),
    episodeNumber: Number(row.episode_number),
    animeTitle: String(row.anime_title),
    routeId: String(row.route_id),
    episodeTitle: String(row.episode_title),
    posterUrl: row.poster_url ? String(row.poster_url) : undefined,
    thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : undefined,
    airingAt: Number(row.airing_at),
    availableAt: String(row.available_at),
    createdAt: String(row.created_at),
  };
}

/**
 * Strictly cloud-backed PostgreSQL persistence store for Web Push subscriptions and deliveries.
 * Requires Supabase service_role admin access and migrated push tables.
 * Intentionally NEVER falls back to local JSON storage for push subscriptions or deliveries.
 */
export class SupabasePushNotificationStore implements IPushNotificationStore {
  private cachedTableCheck: { checkedAt: number; available: boolean; reason: string | null } | null = null;
  private loggedUnavailableReason: string | null = null;

  private getAdminOrNull(): SupabaseClient | null {
    return supabaseService.getAdminClient();
  }

  private async requireReadyAdmin(): Promise<SupabaseClient> {
    const status = await this.checkPersistence();
    const admin = this.getAdminOrNull();
    if (!status.available || !admin) {
      throw new Error(status.reason || 'Persistent Web Push storage is unavailable.');
    }
    return admin;
  }

  public async checkPersistence(): Promise<PushPersistenceStatus> {
    if (!config.supabaseUrl || !config.supabasePublishableKey) {
      const reason =
        'Supabase configuration is missing (SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY). Persistent Web Push storage is unavailable.';
      this.logUnavailableOnce(reason);
      return { available: false, reason };
    }

    const admin = this.getAdminOrNull();
    if (!admin) {
      const reason =
        'SUPABASE_SERVICE_ROLE_KEY is missing or inactive. Persistent Web Push subscription and delivery storage is unavailable.';
      this.logUnavailableOnce(reason);
      return { available: false, reason };
    }

    const now = Date.now();
    if (
      this.cachedTableCheck &&
      (this.cachedTableCheck.available || now - this.cachedTableCheck.checkedAt < 60_000)
    ) {
      return {
        available: this.cachedTableCheck.available,
        reason: this.cachedTableCheck.reason,
      };
    }

    try {
      const { error: subErr } = await admin.from('push_subscriptions').select('id').limit(1);
      if (subErr) {
        const reason = `Push notifications table push_subscriptions unavailable (${subErr.message}). Apply backend/src/db/push-notifications-migration.sql in Supabase.`;
        this.cachedTableCheck = { checkedAt: now, available: false, reason };
        this.logUnavailableOnce(reason);
        return { available: false, reason };
      }

      const { error: delivErr } = await admin.from('notification_deliveries').select('id').limit(1);
      if (delivErr) {
        const reason = `Push notifications table notification_deliveries unavailable (${delivErr.message}). Apply backend/src/db/push-notifications-migration.sql in Supabase.`;
        this.cachedTableCheck = { checkedAt: now, available: false, reason };
        this.logUnavailableOnce(reason);
        return { available: false, reason };
      }

      const { error: snapErr } = await admin
        .from('notification_dispatch_snapshots')
        .select('notification_id')
        .limit(1);
      if (snapErr) {
        const reason = `Push notifications table notification_dispatch_snapshots unavailable (${snapErr.message}). Apply backend/src/db/push-notifications-migration.sql in Supabase.`;
        this.cachedTableCheck = { checkedAt: now, available: false, reason };
        this.logUnavailableOnce(reason);
        return { available: false, reason };
      }

      this.cachedTableCheck = { checkedAt: now, available: true, reason: null };
      this.loggedUnavailableReason = null;
      return { available: true, reason: null };
    } catch (err) {
      const reason = `Failed to verify Supabase Web Push tables: ${err instanceof Error ? err.message : String(err)}`;
      this.cachedTableCheck = { checkedAt: now, available: false, reason };
      this.logUnavailableOnce(reason);
      return { available: false, reason };
    }
  }

  private logUnavailableOnce(reason: string): void {
    if (config.nodeEnv === 'test') return;
    if (this.loggedUnavailableReason === reason) return;
    this.loggedUnavailableReason = reason;
    console.warn(`[PushNotificationStore] ${reason}`);
  }

  public async upsertSubscription(input: UpsertPushSubscriptionInput): Promise<PushSubscriptionRecord> {
    const admin = await this.requireReadyAdmin();
    const nowIso = new Date().toISOString();

    const { data, error } = await admin
      .from('push_subscriptions')
      .upsert(
        {
          user_id: input.userId,
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          platform: input.platform,
          user_agent: input.userAgent ?? null,
          device_label: input.deviceLabel ?? null,
          enabled: true,
          fail_count: 0,
          last_error: null,
          updated_at: nowIso,
        },
        { onConflict: 'endpoint' }
      )
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(`Failed to persist push subscription: ${error?.message || 'unknown error'}`);
    }

    return mapPushSubscriptionRow(data);
  }

  public async listUserSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to list push subscriptions: ${error.message}`);
    }

    return (data || []).map(mapPushSubscriptionRow);
  }

  public async listEnabledUserSubscriptions(userId: string): Promise<PushSubscriptionRecord[]> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .eq('enabled', true)
      .order('updated_at', { ascending: false });

    if (error) {
      throw new Error(`Failed to list active push subscriptions: ${error.message}`);
    }

    return (data || []).map(mapPushSubscriptionRow);
  }

  public async deleteUserSubscription(userId: string, subscriptionId: string): Promise<boolean> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin
      .from('push_subscriptions')
      .delete()
      .eq('id', subscriptionId)
      .eq('user_id', userId)
      .select('id');

    if (error) {
      throw new Error(`Failed to delete push subscription: ${error.message}`);
    }

    return Array.isArray(data) && data.length > 0;
  }

  public async disableSubscription(subscriptionId: string, errorMessage: string): Promise<void> {
    const admin = await this.requireReadyAdmin();
    const nowIso = new Date().toISOString();
    await admin
      .from('push_subscriptions')
      .update({
        enabled: false,
        enabled_updated_at: nowIso,
        last_error: errorMessage.slice(0, 500),
        updated_at: nowIso,
      })
      .eq('id', subscriptionId);
  }

  public async enqueueDeliveriesForNotification(notificationId: string): Promise<number> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin.rpc('enqueue_web_push_deliveries', {
      p_notification_id: notificationId,
    });

    if (error) {
      throw new Error(`Failed to enqueue web push deliveries: ${error.message}`);
    }

    return Number(data ?? 0);
  }

  public async reconcileRecentNotifications(lookbackHours = 24): Promise<number> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin.rpc('reconcile_recent_web_push_deliveries', {
      p_lookback_hours: lookbackHours,
    });

    if (error) {
      throw new Error(`Failed to reconcile recent web push deliveries: ${error.message}`);
    }

    return Number(data ?? 0);
  }

  public async claimDueDeliveries(
    workerId: string,
    batchLimit: number,
    leaseSeconds: number,
    maxClaims = 20
  ): Promise<ClaimedWebPushDelivery[]> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin.rpc('claim_due_web_push_deliveries', {
      p_worker_id: workerId,
      p_batch_limit: batchLimit,
      p_lease_seconds: leaseSeconds,
      p_max_claims: maxClaims,
    });

    if (error) {
      throw new Error(`Failed to claim due web push deliveries: ${error.message}`);
    }

    return (Array.isArray(data) ? data : []).map(mapClaimedDeliveryRow);
  }

  public async renewDeliveryLease(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    leaseSeconds: number
  ): Promise<boolean> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin.rpc('renew_web_push_delivery_lease', {
      p_delivery_id: deliveryId,
      p_worker_id: workerId,
      p_lock_token: lockToken,
      p_lease_seconds: leaseSeconds,
    });

    if (error) {
      throw new Error(`Failed to renew delivery lease: ${error.message}`);
    }

    return Boolean(data);
  }

  public async markDeliverySent(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    subscriptionId: string | null,
    providerStatus: number,
    sentAtIso: string
  ): Promise<boolean> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin.rpc('complete_web_push_delivery_sent', {
      p_delivery_id: deliveryId,
      p_worker_id: workerId,
      p_lock_token: lockToken,
      p_subscription_id: subscriptionId,
      p_provider_status: providerStatus,
      p_sent_at: sentAtIso,
    });

    if (error) {
      throw new Error(`Failed to complete delivery sent: ${error.message}`);
    }

    return Boolean(data);
  }

  public async markDeliveryRetry(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    providerStatus: number | null,
    errorMessage: string,
    nextAttemptAtIso: string,
    maxAttempts: number
  ): Promise<boolean> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin.rpc('complete_web_push_delivery_retry', {
      p_delivery_id: deliveryId,
      p_worker_id: workerId,
      p_lock_token: lockToken,
      p_provider_status: providerStatus,
      p_error_message: errorMessage.slice(0, 500),
      p_next_attempt_at: nextAttemptAtIso,
      p_max_attempts: maxAttempts,
    });

    if (error) {
      throw new Error(`Failed to schedule delivery retry: ${error.message}`);
    }

    return Boolean(data);
  }

  public async markDeliveryFailed(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    providerStatus: number | null,
    errorMessage: string
  ): Promise<boolean> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin.rpc('complete_web_push_delivery_failed', {
      p_delivery_id: deliveryId,
      p_worker_id: workerId,
      p_lock_token: lockToken,
      p_provider_status: providerStatus,
      p_error_message: errorMessage.slice(0, 500),
    });

    if (error) {
      throw new Error(`Failed to mark delivery failed: ${error.message}`);
    }

    return Boolean(data);
  }

  public async markDeliverySkippedGone(
    deliveryId: string,
    workerId: string,
    lockToken: string,
    subscriptionId: string | null,
    providerStatus: number,
    errorMessage: string
  ): Promise<boolean> {
    const admin = await this.requireReadyAdmin();
    const { data, error } = await admin.rpc('complete_web_push_delivery_gone', {
      p_delivery_id: deliveryId,
      p_worker_id: workerId,
      p_lock_token: lockToken,
      p_subscription_id: subscriptionId,
      p_provider_status: providerStatus,
      p_error_message: errorMessage.slice(0, 500),
    });

    if (error) {
      throw new Error(`Failed to mark delivery skipped_gone: ${error.message}`);
    }

    return Boolean(data);
  }
}

export const pushNotificationStore = new SupabasePushNotificationStore();
