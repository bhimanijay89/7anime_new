import { Router } from 'express';
import { relayImage } from '../controllers/image.controller.js';
import { createRateLimitMiddleware } from '../middleware/rateLimit.middleware.js';

export const imageRouter = Router();

const imageRelayLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 240,
  keyPrefix: 'img:relay',
});

imageRouter.get('/', imageRelayLimit, relayImage);
