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
  emailPasswordLogin,
  emailSignup,
  emailVerifyOtp,
  emailResendOtp,
  getUserAlerts,
  setUserAlert,
} from '../controllers/auth.controller.js';
import { optionalAuth, requireAuth } from '../middleware/auth.middleware.js';
import { authRateLimiter } from '../services/auth/rate-limiter.service.js';

export const authRouter = Router();

const policy = authRateLimiter.getPolicyConfig();

const authSensitiveLimit = authRateLimiter.createMiddleware({
  keyPrefix: 'auth:rl:oauth_sensitive',
  windowMs: policy.oauthWindowMs,
  maxRequests: policy.oauthIpMax,
});

const oauthInitLimit = authRateLimiter.createMiddleware({
  keyPrefix: 'auth:rl:oauth_init',
  windowMs: policy.oauthWindowMs,
  maxRequests: policy.oauthIpMax,
});

const usernameCheckLimit = authRateLimiter.createMiddleware({
  keyPrefix: 'auth:rl:username_check',
  windowMs: policy.usernameWindowMs,
  maxRequests: policy.usernameIpMax,
});

// Public auth status & client config
authRouter.get('/status', getAuthStatus);
authRouter.get('/config', getClientAuthConfig);
authRouter.get('/username-available', usernameCheckLimit, checkUsernameAvailability);
authRouter.get('/google', oauthInitLimit, initiateGoogleOAuth);
authRouter.get('/google/url', oauthInitLimit, getGoogleOAuthUrl);
authRouter.get('/google/callback', oauthInitLimit, handleGoogleOAuthCallback);
authRouter.post('/session/exchange', authSensitiveLimit, exchangeAuthTicket);
authRouter.post('/session/refresh', authSensitiveLimit, refreshSession);
authRouter.post('/logout', logout);
authRouter.post('/password-reset', sendPasswordReset);
authRouter.post('/email/login', emailPasswordLogin);
authRouter.post('/email/signup', emailSignup);
authRouter.post('/email/verify-otp', emailVerifyOtp);
authRouter.post('/email/resend', emailResendOtp);
authRouter.post('/email/recovery', sendPasswordReset);

// Passive session check (HTTP 200 with authenticated: false for guests; supports HttpOnly cookies)
authRouter.get('/session', optionalAuth, getSessionState);

// Protected routes (requires valid Supabase JWT)
authRouter.get('/me', requireAuth, getMe);
authRouter.post('/profile', requireAuth, updateProfile);
authRouter.get('/watchlist', requireAuth, getWatchlist);
authRouter.post('/watchlist', requireAuth, updateWatchlist);
authRouter.get('/alerts', requireAuth, getUserAlerts);
authRouter.post('/alerts', requireAuth, setUserAlert);
