import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { FOUR_DAYS_SECONDS } from '../services/cache/redis-cache.service.js';
import { ALLOWED_IMAGE_HOSTS, validateAllowedImageUrl } from '../controllers/image.controller.js';
import { imageRouter } from '../routes/image.route.js';

test('validateAllowedImageUrl enforces HTTPS and strict trusted anime CDN allowlist', () => {
  for (const host of ALLOWED_IMAGE_HOSTS) {
    assert.ok(validateAllowedImageUrl(`https://${host}/images/test.jpg`), `Expected ${host} allowed`);
  }

  // Reject non-HTTPS, credentials, custom ports, private IPs, and arbitrary origins (SSRF guard)
  assert.equal(validateAllowedImageUrl('http://s4.anilist.co/file/1.jpg'), null);
  assert.equal(validateAllowedImageUrl('https://wsrv.nl/?url=https://s4.anilist.co/1.jpg'), null);
  assert.equal(validateAllowedImageUrl('https://127.0.0.1/secret.png'), null);
  assert.equal(validateAllowedImageUrl('https://localhost:3001/api/health'), null);
  assert.equal(validateAllowedImageUrl('https://169.254.169.254/latest/meta-data'), null);
  assert.equal(validateAllowedImageUrl('https://user:pass@s4.anilist.co/1.jpg'), null);
  assert.equal(validateAllowedImageUrl('https://s4.anilist.co:8443/1.jpg'), null);
  assert.equal(validateAllowedImageUrl('javascript:alert(1)'), null);
  assert.equal(validateAllowedImageUrl('/assets/local.png'), null);
});

test('FOUR_DAYS_SECONDS matches exact 345,600s shared Redis TTL', () => {
  assert.equal(FOUR_DAYS_SECONDS, 345_600);
});

test('GET /api/img rejects unallowlisted URLs with HTTP 403', async () => {
  const app = express();
  app.use('/api/img', imageRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));

  try {
    const addr = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/img?url=${encodeURIComponent('https://evil.example/payload.png')}`);
    assert.equal(res.status, 403);
    const body = (await res.json()) as { success?: boolean; error?: string };
    assert.equal(body.success, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
