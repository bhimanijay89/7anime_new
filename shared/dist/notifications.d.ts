export interface PushSubscriptionSummary {
    id: string;
    platform: string;
    deviceLabel: string | null;
    endpointHost: string;
    endpointFingerprint: string;
    enabled: boolean;
    failCount: number;
    lastSuccessAt: string | null;
    lastError: string | null;
    createdAt: string;
    updatedAt: string;
}
export interface VapidPublicKeyStatus {
    enabled: boolean;
    vapidConfigured: boolean;
    persistenceAvailable: boolean;
    publicKey: string | null;
    unavailableReason: string | null;
}
export interface RegisterPushSubscriptionInput {
    endpoint: string;
    keys: {
        p256dh: string;
        auth: string;
    };
    platform?: string;
    deviceLabel?: string;
}
export interface WebPushNotificationPayload {
    type: 'episode_available' | 'test_notification';
    notificationId: string;
    tag: string;
    title: string;
    body: string;
    icon: string;
    badge: string;
    image?: string;
    url: string;
    anilistId?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    timestamp: number;
}
