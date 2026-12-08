import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  CLEARANCE_COOKIE_NAME,
  WebsiteClearanceService,
  clearanceService,
  type ClearanceSessionRecord,
  type ClearanceStore,
} from '../services/security/clearance.service.js';
import { requireClearance, type ClearanceRequest } from '../middleware/clearance.middleware.js';
import { clearanceRouter } from '../routes/clearance.route.js';
import { authRouter } from '../routes/auth.route.js';
import { animeRouter } from '../routes/anime.route.js';
import { notificationRouter } from '../routes/notification.route.js';
import { healthRouter } from '../routes/health.route.js';
import {
  DistributedAuthRateLimiter,
  type RedisCommandClient,
} from '../services/auth/rate-limiter.service.js';
import { createRateLimitMiddleware } from '../middleware/rateLimit.middleware.js';

function createMemoryClearanceStore(opts?: { throwOnAll?: boolean }) {
  const spent = new Map<string, number>();
  const sessions = new Map<string, ClearanceSessionRecord>();

  const store: ClearanceStore = {
    async reserveSpentToken(tokenHash: string) {
      if (opts?.throwOnAll) throw new Error('Redis connection refused');
      if (spent.has(tokenHash)) return false;
      spent.set(tokenHash, Date.now());
      return true;
    },
    async saveSession(record: ClearanceSessionRecord) {
      if (opts?.throwOnAll) throw new Error('Redis connection refused');
      sessions.set(record.id, record);
    },
    async getSession(clearanceId: string) {
      if (opts?.throwOnAll) throw new Error('Redis connection refused');
      return sessions.get(clearanceId) ?? null;
    },
    async deleteSession(clearanceId: string) {
      if (opts?.throwOnAll) throw new Error('Redis connection refused');
      sessions.delete(clearanceId);
    },
  };

  return { spent, sessions, store };
}

function createMemoryRedis(): RedisCommandClient {
  const data = new Map<string, { count: number; expiresAt: number }>();
  return {
    async evalAtomicCounter(key, windowMs) {
      const now = Date.now();
      const cur = data.get(key);
      if (!cur || now >= cur.expiresAt) {
        const next = { count: 1, expiresAt: now + windowMs };
        data.set(key, next);
        return { count: 1, ttlMs: windowMs };
      }
      cur.count += 1;
      return { count: cur.count, ttlMs: Math.max(1000, cur.expiresAt - now) };
    },
    async peekCounter(key) {
      const now = Date.now();
      const cur = data.get(key);
      if (!cur || now >= cur.expiresAt) {
        data.delete(key);
        return { count: 0, ttlMs: -1 };
      }
      return { count: cur.count, ttlMs: Math.max(1000, cur.expiresAt - now) };
    },
    async deleteKey(key) {
      data.delete(key);
    },
  };
}

test('WebsiteClearanceService verifies Turnstile server-side, blocks token replay/hostname/action spoofing, and detects tampering & expiry', async () => {
  let fakeNow = 1_700_000_000_000;
  const { store, sessions } = createMemoryClearanceStore();

  const service = new WebsiteClearanceService({
    store,
    turnstileSecretKey: '0x4AAAAAAATestSecretKeyForUnitTests',
    signingSecret: 'signing-secret-for-unit-tests-64-bytes-min',
    ttlSeconds: 600,
    isProduction: () => true,
    failClosedInProd: true,
    nowFn: () => fakeNow,
    siteverify: async (_secret, token) => {
      if (token === 'valid-entry-token-1' || token === 'valid-entry-token-2') {
        return { success: true, hostname: '7anime-new.vercel.app', action: 'site_entry' };
      }
      if (token === 'wrong-host-token') {
        return { success: true, hostname: 'evil-phish.example.com', action: 'site_entry' };
      }
      if (token === 'wrong-action-token') {
        return { success: true, hostname: '7anime-new.vercel.app', action: 'login' };
      }
      if (token === 'network-outage-token') {
        return { success: false, networkError: true };
      }
      return { success: false, errorCodes: ['invalid-input-response'] };
    },
  });

  // 1. Missing or invalid token rejected without minting clearance
  const missingRes = await service.verifyAndCreateClearance('', { ip: '198.51.100.1' } as any);
  assert.equal(missingRes.ok, false);
  if (!missingRes.ok) {
    assert.equal(missingRes.status, 400);
    assert.equal(missingRes.errorCode, 'TURNSTILE_TOKEN_INVALID');
  }

  const badRes = await service.verifyAndCreateClearance('invalid-token-12345', { ip: '198.51.100.1' } as any);
  assert.equal(badRes.ok, false);
  if (!badRes.ok) {
    assert.equal(badRes.status, 400);
    assert.equal(badRes.errorCode, 'TURNSTILE_TOKEN_EXPIRED');
  }

  // 2. Hostname & action mismatch rejected
  const wrongHost = await service.verifyAndCreateClearance('wrong-host-token', { ip: '198.51.100.1' } as any);
  assert.equal(wrongHost.ok, false);
  if (!wrongHost.ok) assert.equal(wrongHost.errorCode, 'TURNSTILE_HOSTNAME_MISMATCH');

  const wrongAction = await service.verifyAndCreateClearance('wrong-action-token', { ip: '198.51.100.1' } as any);
  assert.equal(wrongAction.ok, false);
  if (!wrongAction.ok) assert.equal(wrongAction.errorCode, 'TURNSTILE_ACTION_MISMATCH');

  // 3. Siteverify network outage fails closed (503)
  const outage = await service.verifyAndCreateClearance('network-outage-token', { ip: '198.51.100.1' } as any);
  assert.equal(outage.ok, false);
  if (!outage.ok) assert.equal(outage.status, 503);

  // 4. Valid token mints HttpOnly SameSite=Lax Secure host-only cookie
  const issued = await service.verifyAndCreateClearance('valid-entry-token-1', { ip: '198.51.100.1' } as any);
  assert.equal(issued.ok, true);
  if (!issued.ok) return;
  assert.match(issued.clearanceId, /^[a-f0-9]{64}$/);
  assert.equal(sessions.size, 1);

  const cookieAttrs = service.getCookieAttributes();
  assert.equal(cookieAttrs.httpOnly, true);
  assert.equal(cookieAttrs.secure, true);
  assert.equal(cookieAttrs.sameSite, 'lax');
  assert.equal(cookieAttrs.path, '/');
  assert.equal('domain' in cookieAttrs, false, 'Cookie must remain host-only (no Domain attribute)');

  // 5. Token replay rejected immediately (400 TURNSTILE_TOKEN_REPLAYED)
  const replayed = await service.verifyAndCreateClearance('valid-entry-token-1', { ip: '198.51.100.2' } as any);
  assert.equal(replayed.ok, false);
  if (!replayed.ok) {
    assert.equal(replayed.status, 400);
    assert.equal(replayed.errorCode, 'TURNSTILE_TOKEN_REPLAYED');
  }

  // 6. Valid cookie passes subsequent validation
  const validCheck = await service.validateRequestClearance({
    headers: { cookie: `${CLEARANCE_COOKIE_NAME}=${issued.cookieValue}` },
  } as any);
  assert.equal(validCheck.valid, true);
  if (validCheck.valid) assert.equal(validCheck.clearanceId, issued.clearanceId);

  // 7. Cookie tamper rejected cleanly
  const tamperedCookie = issued.cookieValue.slice(0, -4) + 'dead';
  const tamperedCheck = await service.validateRequestClearance({
    headers: { cookie: `${CLEARANCE_COOKIE_NAME}=${tamperedCookie}` },
  } as any);
  assert.equal(tamperedCheck.valid, false);
  if (!tamperedCheck.valid) assert.equal(tamperedCheck.reason, 'malformed');

  // 8. Forged localStorage / custom header without cookie is rejected
  const headerSpoofCheck = await service.validateRequestClearance({
    headers: { 'x-clearance-id': issued.clearanceId },
  } as any);
  assert.equal(headerSpoofCheck.valid, false);
  if (!headerSpoofCheck.valid) assert.equal(headerSpoofCheck.reason, 'missing');

  // 9. Expiry invalidates session and cleans it up -> visitor must re-verify
  fakeNow += 601_000;
  const expiredCheck = await service.validateRequestClearance({
    headers: { cookie: `${CLEARANCE_COOKIE_NAME}=${issued.cookieValue}` },
  } as any);
  assert.equal(expiredCheck.valid, false);
  if (!expiredCheck.valid) assert.equal(expiredCheck.reason, 'expired');
  assert.equal(sessions.size, 0);

  // 10. Production Redis outage fails closed (503 CLEARANCE_UNAVAILABLE)
  const brokenRedis = createMemoryClearanceStore({ throwOnAll: true });
  const failClosedSvc = new WebsiteClearanceService({
    store: brokenRedis.store,
    turnstileSecretKey: '0x4AAAAAAATestSecretKeyForUnitTests',
    signingSecret: 'signing-secret-for-unit-tests-64-bytes-min',
    isProduction: () => true,
    failClosedInProd: true,
  });
  const prodCheck = await failClosedSvc.validateRequestClearance({
    headers: { cookie: `${CLEARANCE_COOKIE_NAME}=${issued.cookieValue}` },
  } as any);
  assert.equal(prodCheck.valid, false);
  if (!prodCheck.valid) {
    assert.equal(prodCheck.reason, 'unavailable');
    assert.equal(prodCheck.serviceUnavailable, true);
  }
});

test('HTTP routes enforce website clearance on protected APIs while keeping OAuth, health, session exchange, and clearance endpoints exempt', async () => {
  const { store } = createMemoryClearanceStore();
  const isolatedService = new WebsiteClearanceService({
    store,
    turnstileSecretKey: '0x4AAAAAAATestSecretKeyForUnitTests',
    signingSecret: 'isolated-signing-secret-for-http-test-64-bytes',
    ttlSeconds: 300,
    isProduction: () => false,
    siteverify: async (_secret, token) =>
      token === 'good-turnstile-token'
        ? { success: true, hostname: '7anime-new.vercel.app', action: 'site_entry' }
        : { success: false, errorCodes: ['invalid-input-response'] },
  });

  const origVerifyTokenAndIssue = clearanceService.verifyAndCreateClearance.bind(clearanceService);
  const origValidateReq = clearanceService.validateRequestClearance.bind(clearanceService);
  const origSetCookie = clearanceService.setClearanceCookie.bind(clearanceService);
  const origClearCookie = clearanceService.clearClearanceCookie.bind(clearanceService);
  const origGetTtl = clearanceService.getTtlSeconds.bind(clearanceService);
  const origIsDevBypass = clearanceService.isLocalDevUnconfiguredBypass.bind(clearanceService);
  const origIsConfigured = clearanceService.isVerificationConfigured.bind(clearanceService);

  clearanceService.verifyAndCreateClearance = isolatedService.verifyAndCreateClearance.bind(isolatedService);
  clearanceService.validateRequestClearance = isolatedService.validateRequestClearance.bind(isolatedService);
  clearanceService.setClearanceCookie = isolatedService.setClearanceCookie.bind(isolatedService);
  clearanceService.clearClearanceCookie = isolatedService.clearClearanceCookie.bind(isolatedService);
  clearanceService.getTtlSeconds = isolatedService.getTtlSeconds.bind(isolatedService);
  clearanceService.isLocalDevUnconfiguredBypass = isolatedService.isLocalDevUnconfiguredBypass.bind(isolatedService);
  clearanceService.isVerificationConfigured = isolatedService.isVerificationConfigured.bind(isolatedService);

  const app = express();
  app.use(express.json());
  app.use('/health', healthRouter);
  app.use('/api/health', healthRouter);
  app.use('/api/security/clearance', clearanceRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/anime', animeRouter);
  app.use('/api/notifications', notificationRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;

  try {
    // 1. Health & clearance status work without clearance cookie
    const healthRes = await fetch(`${origin}/api/health`);
    assert.equal(healthRes.status, 200);

    const statusBefore = await fetch(`${origin}/api/security/clearance/status`);
    assert.equal(statusBefore.status, 200);
    const statusJson = (await statusBefore.json()) as any;
    assert.equal(statusJson.verified, false);
    assert.equal(statusJson.required, true);

    // 2. OAuth config, session probe, logout, and session exchange stay exempt from clearance gate
    const authCfg = await fetch(`${origin}/api/auth/config`);
    assert.equal(authCfg.status, 200);

    const sessionProbe = await fetch(`${origin}/api/auth/session`);
    assert.equal(sessionProbe.status, 200);

    const logoutRes = await fetch(`${origin}/api/auth/logout`, { method: 'POST' });
    assert.equal(logoutRes.status, 200);

    const exchangeMissingTicket = await fetch(`${origin}/api/auth/session/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(exchangeMissingTicket.status, 400);

    // 3. Direct calls to protected endpoints WITHOUT clearance cookie are blocked with 403 CLEARANCE_REQUIRED
    for (const [method, url] of [
      ['GET', `${origin}/api/anime/154587/likes`],
      ['GET', `${origin}/api/notifications`],
      ['GET', `${origin}/api/auth/status`],
      ['GET', `${origin}/api/auth/me`],
      ['POST', `${origin}/api/auth/email/login`],
      ['POST', `${origin}/api/auth/email/signup`],
      ['POST', `${origin}/api/auth/email/recovery`],
    ] as const) {
      const blocked = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'x-clearance-id': 'spoof' },
        body: method === 'POST' ? JSON.stringify({ email: 'a@example.com' }) : undefined,
      });
      assert.equal(blocked.status, 403, `${method} ${url} must require clearance`);
      const body = (await blocked.json()) as any;
      assert.equal(body.errorCode, 'CLEARANCE_REQUIRED');
    }

    // 4. POST /api/security/clearance/verify rejects invalid token
    const badVerify = await fetch(`${origin}/api/security/clearance/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'bad-token-123456' }),
    });
    assert.equal(badVerify.status, 400);
    assert.equal(badVerify.headers.get('set-cookie'), null);

    // 5. Valid Turnstile token sets HttpOnly SameSite=Lax cookie and unlocks protected routes
    const goodVerify = await fetch(`${origin}/api/security/clearance/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'good-turnstile-token' }),
    });
    assert.equal(goodVerify.status, 200);
    const setCookie = goodVerify.headers.get('set-cookie') || '';
    assert.match(setCookie, /sevenanime_clearance=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\//i);
    const cookiePair = setCookie.split(';')[0];

    const statusAfter = await fetch(`${origin}/api/security/clearance/status`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(statusAfter.status, 200);
    const statusAfterJson = (await statusAfter.json()) as any;
    assert.equal(statusAfterJson.verified, true);

    // Subsequent requests with valid clearance pass requireClearance (fail only on downstream auth/validation as expected)
    const authStatusUnlocked = await fetch(`${origin}/api/auth/status`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(authStatusUnlocked.status, 200);

    const meUnlocked = await fetch(`${origin}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meUnlocked.status, 401);
  } finally {
    clearanceService.verifyAndCreateClearance = origVerifyTokenAndIssue;
    clearanceService.validateRequestClearance = origValidateReq;
    clearanceService.setClearanceCookie = origSetCookie;
    clearanceService.clearClearanceCookie = origClearCookie;
    clearanceService.getTtlSeconds = origGetTtl;
    clearanceService.isLocalDevUnconfiguredBypass = origIsDevBypass;
    clearanceService.isVerificationConfigured = origIsConfigured;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Hybrid layered Redis rate limiting isolates visitors behind shared IPs, enforces IP backstop, and ignores spoofed headers', async () => {
  const redis = createMemoryRedis();
  const limiter = new DistributedAuthRateLimiter({
    redisClient: redis,
    isProduction: () => true,
    policy: {
      loginWindowMs: 60_000,
      loginIpMax: 3,
      loginFailWindowMs: 60_000,
      loginFailAccountMax: 2,
      loginFailIpMax: 4,
      failClosedInProd: true,
    },
  });

  const sharedIp = '198.51.100.88';
  const clrVisitorA = 'a'.repeat(64);
  const clrVisitorB = 'b'.repeat(64);

  // Visitor A consumes per-clearanceId limit (3 requests)
  for (let i = 0; i < 3; i++) {
    const resA = await limiter.checkAuthAction('login', sharedIp, 'a@example.com', clrVisitorA);
    assert.equal(resA.allowed, true);
  }
  const blockedA = await limiter.checkAuthAction('login', sharedIp, 'a@example.com', clrVisitorA);
  assert.equal(blockedA.allowed, false);

  // Visitor B behind SAME shared IP (NAT/Vercel PoP) still gets full allowance!
  const allowedB = await limiter.checkAuthAction('login', sharedIp, 'b@example.com', clrVisitorB);
  assert.equal(allowedB.allowed, true);

  // IP backstop stops an attacker spawning unlimited clearances on the same IP
  let hitBackstop = false;
  for (let idx = 0; idx < 25; idx++) {
    const clrAttacker = `${idx.toString(16).padStart(2, '0')}`.repeat(32);
    const res = await limiter.checkAuthAction('login', '203.0.113.55', `bot${idx}@example.com`, clrAttacker);
    if (!res.allowed) {
      hitBackstop = true;
      break;
    }
  }
  assert.equal(hitBackstop, true, 'IP backstop must cap clearance churn from one IP');

  // General API rate-limit middleware: ignores client-forged X-Clearance-Id or X-Forwarded-For spoofing
  const app = express();
  app.use((req, _res, next) => {
    const headerClr = req.headers['x-test-verified-clr'];
    if (typeof headerClr === 'string') {
      (req as ClearanceRequest).clearanceId = headerClr;
    }
    next();
  });
  app.use(
    createRateLimitMiddleware({
      keyPrefix: 'test:rl:api',
      maxRequests: 2,
      windowMs: 60_000,
    })
  );
  app.get('/ping', (_req, res) => res.json({ ok: true }));

  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = (srv.address() as AddressInfo).port;
  try {
    // Two calls from same un-verified IP even with forged X-Forwarded-For / X-Clearance-Id exhaust IP quota -> 3rd gets 429
    const r1 = await fetch(`http://127.0.0.1:${port}/ping`, {
      headers: { 'x-forwarded-for': '1.2.3.4', 'x-clearance-id': 'c'.repeat(64) },
    });
    const r2 = await fetch(`http://127.0.0.1:${port}/ping`, {
      headers: { 'x-forwarded-for': '5.6.7.8', 'x-clearance-id': 'd'.repeat(64) },
    });
    const r3 = await fetch(`http://127.0.0.1:${port}/ping`, {
      headers: { 'x-forwarded-for': '9.10.11.12', 'x-clearance-id': 'e'.repeat(64) },
    });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('Vercel first-party /api proxy configs and frontend bundle boundary contain no secret keys', async () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, '../../..');

  for (const relPath of ['vercel.json', 'frontend/vercel.json']) {
    const raw = await fs.readFile(path.join(repoRoot, relPath), 'utf8');
    const cfg = JSON.parse(raw);
    assert.ok(Array.isArray(cfg.rewrites));
    assert.equal(cfg.rewrites[0]?.source, '/api/:path*');
    assert.equal(cfg.rewrites[0]?.destination, 'https://sevenanime-new.onrender.com/api/:path*');
  }

  const clientSrc = await fs.readFile(path.join(repoRoot, 'frontend/src/services/apiClient.ts'), 'utf8');
  assert.doesNotMatch(clientSrc, /TURNSTILE_SECRET_KEY|CLEARANCE_SIGNING_SECRET|UPSTASH_REDIS/);
  assert.match(clientSrc, /credentials:\s*fetchOptions\.credentials\s*\?\?\s*'include'/);
  assert.match(clientSrc, /CLEARANCE_REQUIRED/);
});
