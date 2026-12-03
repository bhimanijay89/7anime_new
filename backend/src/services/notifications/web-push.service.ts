import * as webpush from 'web-push';
import type { WebPushNotificationPayload } from '@7anime/shared';
import { config, getVapidValidationState } from '../../config/env.js';
import type { IWebPushSender, WebPushSendOutcome } from './notification.types.js';

export interface WebPushServiceOptions {
  vapidPublicKey?: string;
  vapidPrivateKey?: string;
  vapidSubject?: string;
  client?: typeof webpush;
  ttlSeconds?: number;
  requestTimeoutMs?: number;
}

/**
 * Wraps the `web-push` library with lazy/safe VAPID validation and strict bounded HTTP timeouts.
 * Missing or malformed VAPID configuration never throws during boot and never logs secrets.
 */
export class WebPushService implements IWebPushSender {
  private publicKey: string | null;
  private privateKey: string | null;
  private readonly subject: string | null;
  private unavailableReason: string | null;
  private readonly client: typeof webpush;
  private readonly ttlSeconds: number;
  private readonly requestTimeoutMs: number;
  private configured: boolean;
  private loggedUnavailable = false;

  constructor(options: WebPushServiceOptions = {}) {
    this.client = options.client ?? webpush;
    this.ttlSeconds = options.ttlSeconds ?? 86_400; // 24h push relay retention
    // Explicitly cap outbound push relay calls well below the 60s delivery lease
    this.requestTimeoutMs = Math.max(1_000, options.requestTimeoutMs ?? 15_000);

    const hasCustomOptions =
      options.vapidPublicKey !== undefined ||
      options.vapidPrivateKey !== undefined ||
      options.vapidSubject !== undefined;

    if (hasCustomOptions) {
      this.publicKey = options.vapidPublicKey?.trim() || null;
      this.privateKey = options.vapidPrivateKey?.trim() || null;
      this.subject = options.vapidSubject?.trim() || null;
      this.configured = Boolean(this.publicKey && this.privateKey && this.subject);
      this.unavailableReason = this.configured
        ? null
        : 'Web Push VAPID credentials are incomplete or disabled.';
    } else {
      const state = getVapidValidationState();
      this.configured = state.configured;
      this.publicKey = state.configured ? config.vapidPublicKey ?? null : null;
      this.privateKey = state.configured ? config.vapidPrivateKey ?? null : null;
      this.subject = state.configured ? config.vapidSubject ?? null : null;
      this.unavailableReason = state.warning ?? null;
    }

    if (this.configured && this.subject && this.publicKey && this.privateKey) {
      try {
        this.client.setVapidDetails(this.subject, this.publicKey, this.privateKey);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.configured = false;
        this.unavailableReason = `Web Push VAPID initialization failed (${msg}).`;
        this.publicKey = null;
        this.privateKey = null;
      }
    }
  }

  public isConfigured(): boolean {
    return this.configured;
  }

  public getPublicKey(): string | null {
    return this.configured ? this.publicKey : null;
  }

  public getRequestTimeoutMs(): number {
    return this.requestTimeoutMs;
  }

  public getUnavailableReason(): string | null {
    if (!this.configured && !this.loggedUnavailable && config.nodeEnv !== 'test') {
      this.loggedUnavailable = true;
      console.warn(`[WebPushService] ${this.unavailableReason || 'Web Push unavailable.'}`);
    }
    return this.unavailableReason;
  }

  public async sendNotification(
    subscription: { endpoint: string; p256dh: string; auth: string },
    payload: WebPushNotificationPayload
  ): Promise<WebPushSendOutcome> {
    if (!this.configured) {
      return {
        kind: 'permanent_error',
        statusCode: null,
        error: this.getUnavailableReason() || 'Web Push VAPID configuration is missing.',
      };
    }

    const serialized = JSON.stringify(payload);
    let hardTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      const sendPromise = this.client.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.p256dh,
            auth: subscription.auth,
          },
        },
        serialized,
        {
          TTL: this.ttlSeconds,
          timeout: this.requestTimeoutMs,
          urgency: 'normal',
          topic: payload.tag.slice(0, 32),
          vapidDetails:
            this.subject && this.publicKey && this.privateKey
              ? {
                  subject: this.subject,
                  publicKey: this.publicKey,
                  privateKey: this.privateKey,
                }
              : undefined,
        }
      );

      // Guard against socket stalls that ignore per-packet socket timeouts
      const timeoutCeilingMs = this.requestTimeoutMs + 2_000;
      const timeoutPromise = new Promise<never>((_, reject) => {
        hardTimer = setTimeout(() => {
          reject(new Error(`Web Push provider request exceeded ${timeoutCeilingMs}ms timeout`));
        }, timeoutCeilingMs);
        hardTimer.unref?.();
      });

      const response = await Promise.race([sendPromise, timeoutPromise]);

      return {
        kind: 'sent',
        statusCode: response?.statusCode ?? 201,
      };
    } catch (err: unknown) {
      const anyErr = err as { statusCode?: number; body?: string; message?: string } | undefined;
      const statusCode = typeof anyErr?.statusCode === 'number' ? anyErr.statusCode : null;
      const message =
        (anyErr?.message ? String(anyErr.message) : '') ||
        (anyErr?.body ? String(anyErr.body) : '') ||
        'Web Push delivery error';

      // Expired or unsubscribed endpoints must be disabled/skipped immediately
      if (statusCode === 404 || statusCode === 410) {
        return {
          kind: 'gone',
          statusCode,
          error: `Subscription expired (HTTP ${statusCode})`,
        };
      }

      // Non-retryable 4xx (excluding 408 Request Timeout & 429 Rate Limit)
      if (
        statusCode !== null &&
        statusCode >= 400 &&
        statusCode < 500 &&
        statusCode !== 408 &&
        statusCode !== 429
      ) {
        return {
          kind: 'permanent_error',
          statusCode,
          error: `Rejected by push service (HTTP ${statusCode}): ${message}`,
        };
      }

      // 408, 429, 5xx, or network timeouts are transient and eligible for bounded retry
      return {
        kind: 'transient_error',
        statusCode,
        error: statusCode ? `Push relay transient failure (HTTP ${statusCode}): ${message}` : message,
      };
    } finally {
      if (hardTimer) {
        clearTimeout(hardTimer);
      }
    }
  }
}

export function sanitizePushText(raw: string | undefined | null, fallback = ''): string {
  if (!raw) return fallback;
  return String(raw)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim() || fallback;
}

export const webPushService = new WebPushService();
