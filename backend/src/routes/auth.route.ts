import { Router } from 'express';
import {
  getAuthStatus,
  getClientAuthConfig,
  checkUsernameAvailability,
  initiateGoogleOAuth,
  getGoogleOAuthUrl,
  handleGoogleOAuthCallback,
  exchangeAuthTicket,
  refreshSession,
  logout,
  getSessionState,
  getMe,
  updateProfile,
  getWatchlist,
  updateWatchlist,
  sendPasswordReset,
  getUserAlerts,
  setUserAlert,
} from '../controllers/auth.controller.js';
import { optionalAuth, requireAuth } from '../middleware/auth.middleware.js';
import { createRateLimitMiddleware } from '../middleware/rateLimit.middleware.js';

export const authRouter = Router();

const authSensitiveLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 20,
  keyPrefix: 'auth:sensitive',
});

const passwordResetLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 5,
  keyPrefix: 'auth:password-reset',
});

const usernameCheckLimit = createRateLimitMiddleware({
  windowMs: 60_000,
  maxRequests: 30,
  keyPrefix: 'auth:username-check',
});

// Public auth status & client config
authRouter.get('/status', getAuthStatus);
authRouter.get('/config', getClientAuthConfig);
authRouter.get('/username-available', usernameCheckLimit, checkUsernameAvailability);
authRouter.get('/google', initiateGoogleOAuth);
authRouter.get('/google/url', getGoogleOAuthUrl);
authRouter.get('/google/callback', handleGoogleOAuthCallback);
authRouter.post('/session/exchange', authSensitiveLimit, exchangeAuthTicket);
authRouter.post('/session/refresh', authSensitiveLimit, refreshSession);
authRouter.post('/logout', logout);
authRouter.post('/password-reset', passwordResetLimit, sendPasswordReset);

// Passive session check (HTTP 200 with authenticated: false for guests; supports HttpOnly cookies)
authRouter.get('/session', optionalAuth, getSessionState);

// Protected routes (requires valid Supabase JWT)
authRouter.get('/me', requireAuth, getMe);
authRouter.post('/profile', requireAuth, updateProfile);
authRouter.get('/watchlist', requireAuth, getWatchlist);
authRouter.post('/watchlist', requireAuth, updateWatchlist);
authRouter.get('/alerts', requireAuth, getUserAlerts);
authRouter.post('/alerts', requireAuth, setUserAlert);
