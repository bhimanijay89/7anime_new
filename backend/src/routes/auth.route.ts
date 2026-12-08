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
  removeFromWatchlist,
  importWatchlist,
  getLikedAnimes,
  getWatchHistory,
  recordWatchHistory,
  clearWatchHistory,
  getLibraryFolders,
  upsertLibraryFolder,
  deleteLibraryFolder,
  sendPasswordReset,
  emailPasswordLogin,
  emailSignup,
  emailVerifyOtp,
  emailResendOtp,
  getUserAlerts,
  setUserAlert,
} from '../controllers/auth.controller.js';
import { optionalAuth, requireAuth } from '../middleware/auth.middleware.js';
import { requireClearance } from '../middleware/clearance.middleware.js';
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

// Public auth config & OAuth redirect flows (clearance enforced on interactive auth + session exchange)
authRouter.get('/config', getClientAuthConfig);
authRouter.get('/google', oauthInitLimit, initiateGoogleOAuth);
authRouter.get('/google/url', oauthInitLimit, getGoogleOAuthUrl);
authRouter.get('/google/callback', oauthInitLimit, handleGoogleOAuthCallback);
authRouter.post('/session/exchange', authSensitiveLimit, exchangeAuthTicket);
authRouter.get('/session', optionalAuth, getSessionState);
authRouter.post('/logout', logout);

// Website-entry clearance required for interactive auth gateway
authRouter.get('/status', requireClearance, getAuthStatus);
authRouter.get('/username-available', requireClearance, usernameCheckLimit, checkUsernameAvailability);
authRouter.post('/session/refresh', requireClearance, authSensitiveLimit, refreshSession);
authRouter.post('/password-reset', requireClearance, sendPasswordReset);
authRouter.post('/email/login', requireClearance, emailPasswordLogin);
authRouter.post('/email/signup', requireClearance, emailSignup);
authRouter.post('/email/verify-otp', requireClearance, emailVerifyOtp);
authRouter.post('/email/resend', requireClearance, emailResendOtp);
authRouter.post('/email/recovery', requireClearance, sendPasswordReset);

// Protected routes (requires valid clearance + valid Supabase JWT)
authRouter.get('/me', requireClearance, requireAuth, getMe);
authRouter.post('/profile', requireClearance, requireAuth, updateProfile);
authRouter.get('/watchlist', requireClearance, requireAuth, getWatchlist);
authRouter.post('/watchlist', requireClearance, requireAuth, updateWatchlist);
authRouter.post('/watchlist/import', requireClearance, requireAuth, importWatchlist);
authRouter.delete('/watchlist/:animeId', requireClearance, requireAuth, removeFromWatchlist);
authRouter.get('/likes', requireClearance, requireAuth, getLikedAnimes);
authRouter.get('/history', requireClearance, requireAuth, getWatchHistory);
authRouter.post('/history', requireClearance, requireAuth, recordWatchHistory);
authRouter.delete('/history', requireClearance, requireAuth, clearWatchHistory);
authRouter.get('/folders', requireClearance, requireAuth, getLibraryFolders);
authRouter.post('/folders', requireClearance, requireAuth, upsertLibraryFolder);
authRouter.put('/folders/:folderId', requireClearance, requireAuth, upsertLibraryFolder);
authRouter.delete('/folders/:folderId', requireClearance, requireAuth, deleteLibraryFolder);
authRouter.get('/alerts', requireClearance, requireAuth, getUserAlerts);
authRouter.post('/alerts', requireClearance, requireAuth, setUserAlert);
