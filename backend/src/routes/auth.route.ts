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

// Public auth & OAuth gateway routes
authRouter.get('/config', getClientAuthConfig);
authRouter.get('/google', oauthInitLimit, initiateGoogleOAuth);
authRouter.get('/google/url', oauthInitLimit, getGoogleOAuthUrl);
authRouter.get('/google/callback', oauthInitLimit, handleGoogleOAuthCallback);
authRouter.post('/session/exchange', authSensitiveLimit, exchangeAuthTicket);
authRouter.get('/session', optionalAuth, getSessionState);
authRouter.post('/logout', logout);
authRouter.get('/status', getAuthStatus);
authRouter.get('/username-available', usernameCheckLimit, checkUsernameAvailability);
authRouter.post('/session/refresh', authSensitiveLimit, refreshSession);
authRouter.post('/password-reset', sendPasswordReset);
authRouter.post('/email/login', emailPasswordLogin);
authRouter.post('/email/signup', emailSignup);
authRouter.post('/email/verify-otp', emailVerifyOtp);
authRouter.post('/email/resend', emailResendOtp);
authRouter.post('/email/recovery', sendPasswordReset);

// Protected routes (requires valid Supabase JWT)
authRouter.get('/me', requireAuth, getMe);
authRouter.post('/profile', requireAuth, updateProfile);
authRouter.get('/watchlist', requireAuth, getWatchlist);
authRouter.post('/watchlist', requireAuth, updateWatchlist);
authRouter.post('/watchlist/import', requireAuth, importWatchlist);
authRouter.delete('/watchlist/:animeId', requireAuth, removeFromWatchlist);
authRouter.get('/likes', requireAuth, getLikedAnimes);
authRouter.get('/history', requireAuth, getWatchHistory);
authRouter.post('/history', requireAuth, recordWatchHistory);
authRouter.delete('/history', requireAuth, clearWatchHistory);
authRouter.get('/folders', requireAuth, getLibraryFolders);
authRouter.post('/folders', requireAuth, upsertLibraryFolder);
authRouter.put('/folders/:folderId', requireAuth, upsertLibraryFolder);
authRouter.delete('/folders/:folderId', requireAuth, deleteLibraryFolder);
authRouter.get('/alerts', requireAuth, getUserAlerts);
authRouter.post('/alerts', requireAuth, setUserAlert);
