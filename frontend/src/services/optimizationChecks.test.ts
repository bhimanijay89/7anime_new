import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '../..');
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');

test('SEO & Agentic Discovery files (robots.txt, llms.txt, sitemap.xml, .well-known/ard.json) are valid', async () => {
  const robots = await fs.readFile(path.join(FRONTEND_DIR, 'public/robots.txt'), 'utf8');
  assert.match(robots, /User-agent:\s*\*/);
  assert.match(robots, /Allow:\s*\//);
  assert.match(robots, /Disallow:\s*\/api\//);
  assert.match(robots, /Sitemap:\s*https:\/\/7anime-new\.vercel\.app\/sitemap\.xml/);

  const llms = await fs.readFile(path.join(FRONTEND_DIR, 'public/llms.txt'), 'utf8');
  assert.ok(llms.startsWith('# 7Anime'));
  assert.match(llms, /https:\/\/7anime-new\.vercel\.app\/anime/);
  assert.match(llms, /https:\/\/7anime-new\.vercel\.app\/schedule/);

  const sitemap = await fs.readFile(path.join(FRONTEND_DIR, 'public/sitemap.xml'), 'utf8');
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(sitemap, /<loc>https:\/\/7anime-new\.vercel\.app\/<\/loc>/);

  const ardRaw = await fs.readFile(path.join(FRONTEND_DIR, 'public/.well-known/ard.json'), 'utf8');
  const ard = JSON.parse(ardRaw);
  assert.equal(ard.specVersion, '0.91');
  assert.equal(ard.host.identifier, '7anime-new.vercel.app');
  assert.ok(Array.isArray(ard.entries));
  for (const entry of ard.entries) {
    assert.match(entry.identifier, /^urn:air:7anime-new\.vercel\.app:/);
    assert.ok(Boolean(entry.url) !== Boolean(entry.data), 'Entry must specify exactly one of url or data');
  }
});

test('vercel.json preserves frontend-only SPA routing, dotted slugs, content-types, and security headers', async () => {
  const raw = await fs.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8');
  const cfg = JSON.parse(raw);

  assert.equal(cfg.services, undefined, 'Must not declare a Vercel backend service');
  assert.equal(cfg.outputDirectory, 'frontend/dist');
  assert.deepEqual(cfg.rewrites, [{ source: '/(.*)', destination: '/index.html' }]);

  const globalHeaders = cfg.headers.find((h: any) => h.source === '/(.*)')?.headers ?? [];
  const headerMap = new Map(globalHeaders.map((h: any) => [h.key, h.value]));
  assert.equal(headerMap.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(headerMap.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(headerMap.get('X-Frame-Options'), 'DENY');
  assert.equal(headerMap.get('Cross-Origin-Opener-Policy'), 'same-origin-allow-popups');
  assert.ok(String(headerMap.get('Content-Security-Policy-Report-Only') || '').includes("default-src 'self'"));
  assert.equal(String(headerMap.get('Content-Security-Policy-Report-Only') || '').includes('require-trusted-types-for'), false);

  const ardHeaders = cfg.headers.find((h: any) => h.source === '/.well-known/ard.json')?.headers ?? [];
  const ardHeaderMap = new Map(ardHeaders.map((h: any) => [h.key, h.value]));
  assert.equal(ardHeaderMap.get('Content-Type'), 'application/ard+json; charset=utf-8');
  assert.equal(ardHeaderMap.get('Access-Control-Allow-Origin'), '*');
});

test('index.html has bounded preconnects, critical Latin font preload, and navbar logo WebP is under 15 KiB', async () => {
  const html = await fs.readFile(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
  const preconnects = html.match(/rel="preconnect"/g) ?? [];
  assert.ok(preconnects.length >= 2 && preconnects.length <= 4, `Expected <= 4 preconnects, got ${preconnects.length}`);
  assert.match(html, /rel="preload" href="\/assets\/fonts\/geist-latin-wght-normal\.woff2" as="font" type="font\/woff2" crossorigin/);

  const webpStat = await fs.stat(path.join(FRONTEND_DIR, 'public/assets/branding/7anime-logo.webp'));
  const pngStat = await fs.stat(path.join(FRONTEND_DIR, 'public/assets/branding/7anime-logo.png'));
  assert.ok(webpStat.size < 15 * 1024, `Expected WebP logo < 15 KiB, got ${webpStat.size}`);
  assert.ok(pngStat.size > 0, 'Original PNG logo must remain as fallback');

  const logoTsx = await fs.readFile(path.join(FRONTEND_DIR, 'src/components/common/Logo.tsx'), 'utf8');
  assert.match(logoTsx, /\/assets\/branding\/7anime-logo\.webp/);
  assert.match(logoTsx, /fetchPriority=\{priority \? 'high' : undefined\}/);
  assert.match(logoTsx, /loading=\{priority \? 'eager' : 'lazy'\}/);
  assert.match(logoTsx, /decoding="async"/);
});

test('HomePage enforces active-only initial hero loading, small thumbnails, and accessible View All labels', async () => {
  const homeTsx = await fs.readFile(path.join(FRONTEND_DIR, 'src/pages/HomePage.tsx'), 'utf8');
  assert.match(homeTsx, /loadedSlides\.includes\(idx\)/);
  assert.match(homeTsx, /viewAllAriaLabel="View all popular anime"/);
  assert.match(homeTsx, /viewAllAriaLabel="View all movies"/);
  assert.match(homeTsx, /viewAllAriaLabel=\{`View all \$\{selectedGenre\.toLowerCase\(\)\} anime`\}/);
  assert.match(homeTsx, /'View all newest anime'/);
  assert.match(homeTsx, /thumbnail:\s*a\.poster \|\| a\.banner/);

  const supabaseTs = await fs.readFile(path.join(FRONTEND_DIR, 'src/services/supabase.ts'), 'utf8');
  assert.match(supabaseTs, /import\('@supabase\/supabase-js'\)/);

  const appCtx = await fs.readFile(path.join(FRONTEND_DIR, 'src/context/AppContext.tsx'), 'utf8');
  const stripNonPkceIdx = appCtx.indexOf('if (hasSensitiveQueryParams && !hasPkceCode)');
  const getClientCallbackIdx = appCtx.indexOf('if (hasPkceCode || hasSupabaseHashCallback)');
  const attachIdx = appCtx.indexOf('attachSupabaseAuthListener(sb);', getClientCallbackIdx);
  const getSessionIdx = appCtx.indexOf('sb.auth.getSession()', getClientCallbackIdx);
  const clearPkceIdx = appCtx.indexOf('if (hasPkceCode) {', getSessionIdx);
  assert.ok(stripNonPkceIdx > 0 && getClientCallbackIdx > stripNonPkceIdx);
  assert.ok(attachIdx > getClientCallbackIdx && getSessionIdx > attachIdx && clearPkceIdx > getSessionIdx);
  assert.match(appCtx, /let listenerAttached = false;/);

  const animeCard = await fs.readFile(path.join(FRONTEND_DIR, 'src/components/AnimeCard.tsx'), 'utf8');
  assert.match(animeCard, /!anime\.poster\.includes\('\/cover\/large\/'\)/);
  assert.match(animeCard, /onError=\{handlePosterError\}/);
});
