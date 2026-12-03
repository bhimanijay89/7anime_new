import { Router } from 'express';
import { NotificationController } from '../controllers/notification.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { createRateLimitMiddleware } from '../middleware/rateLimit.middleware.js';

export const notificationRouter = Router();

const pushReadLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 60,
  keyPrefix: 'notifications:push:read',
});

const pushWriteLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 20,
  keyPrefix: 'notifications:push:write',
});

const pushTestLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 5,
  keyPrefix: 'notifications:push:test',
});

notificationRouter.get(
  '/push/vapid-public-key',
  requireAuth,
  pushReadLimit,
  NotificationController.getVapidPublicKey
);

notificationRouter.get(
  '/push/subscriptions',
  requireAuth,
  pushReadLimit,
  NotificationController.listSubscriptions
);

notificationRouter.post(
  '/push/subscriptions',
  requireAuth,
  pushWriteLimit,
  NotificationController.upsertSubscription
);

notificationRouter.delete(
  '/push/subscriptions/:id',
  requireAuth,
  pushWriteLimit,
  NotificationController.deleteSubscription
);

notificationRouter.post(
  '/push/test',
  requireAuth,
  pushTestLimit,
  NotificationController.sendTestNotification
);
