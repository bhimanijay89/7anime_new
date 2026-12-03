import type { Response } from 'express';
import type { VapidPublicKeyStatus } from '@7anime/shared';
import type { AuthenticatedRequest } from '../middleware/auth.middleware.js';
import { toPushSubscriptionSummary } from '../services/notifications/notification.types.js';
import { pushNotificationStore } from '../services/notifications/push-notification.store.js';
import { webPushService } from '../services/notifications/web-push.service.js';
import { notificationDispatcher } from '../services/notifications/notification-dispatcher.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function decodeBase64Url(value: string): Buffer | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) return null;
  const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  try {
    return Buffer.from(normalized + pad, 'base64');
  } catch {
    return null;
  }
}

function sanitizeOptionalText(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

export interface ValidatedSubscriptionPayload {
  endpoint: string;
  p256dh: string;
  auth: string;
  platform: string;
  deviceLabel: string | null;
}

export function validatePushSubscriptionInput(
  body: unknown
): { ok: true; data: ValidatedSubscriptionPayload } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const raw = body as Record<string, unknown>;
  const rawEndpoint = typeof raw.endpoint === 'string' ? raw.endpoint.trim() : '';
  if (!rawEndpoint || rawEndpoint.length > 2048 || /\s/.test(rawEndpoint)) {
    return { ok: false, error: 'A valid HTTPS push subscription endpoint is required.' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawEndpoint);
  } catch {
    return { ok: false, error: 'Push subscription endpoint is not a valid URL.' };
  }

  if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname) {
    return { ok: false, error: 'Push subscription endpoint must use HTTPS.' };
  }

  const keys = raw.keys;
  if (!keys || typeof keys !== 'object') {
    return { ok: false, error: 'Push subscription keys object (p256dh, auth) is required.' };
  }

  const rawP256dh = (keys as Record<string, unknown>).p256dh;
  const rawAuth = (keys as Record<string, unknown>).auth;
  if (typeof rawP256dh !== 'string' || typeof rawAuth !== 'string') {
    return { ok: false, error: 'Both keys.p256dh and keys.auth strings are required.' };
  }

  const p256dhBytes = decodeBase64Url(rawP256dh);
  if (!p256dhBytes || p256dhBytes.length !== 65 || p256dhBytes[0] !== 0x04) {
    return { ok: false, error: 'keys.p256dh must be a valid 65-byte uncompressed P-256 public key.' };
  }

  const authBytes = decodeBase64Url(rawAuth);
  if (!authBytes || authBytes.length !== 16) {
    return { ok: false, error: 'keys.auth must be a valid 16-byte Web Push authentication secret.' };
  }

  const platform =
    sanitizeOptionalText(raw.platform, 32)?.toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'web';
  const deviceLabel = sanitizeOptionalText(raw.deviceLabel, 80);

  return {
    ok: true,
    data: {
      endpoint: parsedUrl.toString(),
      p256dh: rawP256dh.trim(),
      auth: rawAuth.trim(),
      platform,
      deviceLabel,
    },
  };
}

function setNoStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

export class NotificationController {
  /**
   * GET /api/notifications/push/vapid-public-key
   */
  public static async getVapidPublicKey(req: AuthenticatedRequest, res: Response): Promise<void> {
    setNoStore(res);
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }

    const vapidConfigured = webPushService.isConfigured();
    const persistence = await pushNotificationStore.checkPersistence();
    const enabled = vapidConfigured && persistence.available;
    const unavailableReason = !persistence.available
      ? persistence.reason
      : !vapidConfigured
        ? webPushService.getUnavailableReason()
        : null;

    const payload: VapidPublicKeyStatus = {
      enabled,
      vapidConfigured,
      persistenceAvailable: persistence.available,
      publicKey: enabled ? webPushService.getPublicKey() : null,
      unavailableReason,
    };

    res.json({ success: true, data: payload });
  }

  /**
   * GET /api/notifications/push/subscriptions
   */
  public static async listSubscriptions(req: AuthenticatedRequest, res: Response): Promise<void> {
    setNoStore(res);
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }

    const persistence = await pushNotificationStore.checkPersistence();
    if (!persistence.available) {
      res.status(503).json({
        success: false,
        error: 'ServiceUnavailable',
        message: persistence.reason || 'Persistent Web Push storage is unavailable.',
      });
      return;
    }

    try {
      const records = await pushNotificationStore.listUserSubscriptions(req.user.id);
      res.json({
        success: true,
        data: records.map(toPushSubscriptionSummary),
      });
    } catch (err) {
      console.error('[NotificationController.listSubscriptions] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve push subscriptions.',
      });
    }
  }

  /**
   * POST /api/notifications/push/subscriptions
   */
  public static async upsertSubscription(req: AuthenticatedRequest, res: Response): Promise<void> {
    setNoStore(res);
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }

    if (!webPushService.isConfigured()) {
      res.status(503).json({
        success: false,
        error: 'ServiceUnavailable',
        message: webPushService.getUnavailableReason() || 'Web Push notifications are not configured on the server.',
      });
      return;
    }

    const persistence = await pushNotificationStore.checkPersistence();
    if (!persistence.available) {
      res.status(503).json({
        success: false,
        error: 'ServiceUnavailable',
        message: persistence.reason || 'Persistent Web Push storage is unavailable.',
      });
      return;
    }

    const validation = validatePushSubscriptionInput(req.body);
    if (!validation.ok) {
      res.status(400).json({
        success: false,
        error: 'ValidationError',
        message: validation.error,
      });
      return;
    }

    try {
      const uaHeader = sanitizeOptionalText(req.headers['user-agent'], 300);
      const record = await pushNotificationStore.upsertSubscription({
        userId: req.user.id,
        endpoint: validation.data.endpoint,
        p256dh: validation.data.p256dh,
        auth: validation.data.auth,
        platform: validation.data.platform,
        userAgent: uaHeader,
        deviceLabel: validation.data.deviceLabel,
      });

      res.status(200).json({
        success: true,
        data: toPushSubscriptionSummary(record),
      });
    } catch (err) {
      console.error('[NotificationController.upsertSubscription] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to save push subscription.',
      });
    }
  }

  /**
   * DELETE /api/notifications/push/subscriptions/:id
   */
  public static async deleteSubscription(req: AuthenticatedRequest, res: Response): Promise<void> {
    setNoStore(res);
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }

    const subscriptionId = String(req.params.id || '').trim();
    if (!UUID_REGEX.test(subscriptionId)) {
      res.status(400).json({
        success: false,
        error: 'ValidationError',
        message: 'Invalid subscription ID format.',
      });
      return;
    }

    const persistence = await pushNotificationStore.checkPersistence();
    if (!persistence.available) {
      res.status(503).json({
        success: false,
        error: 'ServiceUnavailable',
        message: persistence.reason || 'Persistent Web Push storage is unavailable.',
      });
      return;
    }

    try {
      const deleted = await pushNotificationStore.deleteUserSubscription(req.user.id, subscriptionId);
      if (!deleted) {
        res.status(404).json({
          success: false,
          error: 'NotFound',
          message: 'Push subscription not found.',
        });
        return;
      }

      res.json({ success: true, data: { deletedId: subscriptionId } });
    } catch (err) {
      console.error('[NotificationController.deleteSubscription] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to delete push subscription.',
      });
    }
  }

  /**
   * POST /api/notifications/push/test
   * Sends a test push to the authenticated caller's registered devices without touching episode schedules.
   */
  public static async sendTestNotification(req: AuthenticatedRequest, res: Response): Promise<void> {
    setNoStore(res);
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }

    if (!webPushService.isConfigured()) {
      res.status(503).json({
        success: false,
        error: 'ServiceUnavailable',
        message: webPushService.getUnavailableReason() || 'Web Push notifications are not configured on the server.',
      });
      return;
    }

    const persistence = await pushNotificationStore.checkPersistence();
    if (!persistence.available) {
      res.status(503).json({
        success: false,
        error: 'ServiceUnavailable',
        message: persistence.reason || 'Persistent Web Push storage is unavailable.',
      });
      return;
    }

    try {
      const result = await notificationDispatcher.sendTestPushForUser(req.user.id);
      if (result.totalDevices === 0) {
        res.status(400).json({
          success: false,
          error: 'NoActiveSubscriptions',
          message: 'Enable browser notifications on this device first before sending a test alert.',
        });
        return;
      }

      res.json({
        success: result.sent > 0,
        data: result,
        message:
          result.sent > 0
            ? `Test notification sent to ${result.sent} device(s).`
            : 'No devices accepted the test notification. Please re-enable notifications on this device.',
      });
    } catch (err) {
      console.error('[NotificationController.sendTestNotification] Error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to send test push notification.',
      });
    }
  }
}
