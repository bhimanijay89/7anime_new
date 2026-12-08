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

test('vercel.json preserves frontend-only SPA routing, static exclusions, dotted slugs, content-types, and security headers', async () => {
  const raw = await fs.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8');
  const cfg = JSON.parse(raw);

  assert.equal(cfg.services, undefined, 'Must not declare a Vercel backend service');
  assert.equal(cfg.outputDirectory, 'frontend/dist');
  assert.deepEqual(cfg.rewrites, [
    {
      source: '/api/:path*',
      destination: 'https://sevenanime-new.onrender.com/api/:path*',
    },
    {
      source: '/((?!api/|robots\\.txt|llms\\.txt|sitemap\\.xml|assets/|\\.well-known/).*)',
      destination: '/index.html',
    },
  ]);

  const globalHeaders = cfg.headers.find((h: any) => h.source === '/(.*)')?.headers ?? [];
  const headerMap = new Map(globalHeaders.map((h: any) => [h.key, h.value]));
  assert.equal(headerMap.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(headerMap.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.equal(headerMap.get('X-Frame-Options'), 'SAMEORIGIN');
  assert.equal(headerMap.get('Cross-Origin-Opener-Policy'), 'same-origin-allow-popups');
  assert.ok(String(headerMap.get('Content-Security-Policy-Report-Only') || '').includes("default-src 'self'"));
  assert.equal(String(headerMap.get('Content-Security-Policy-Report-Only') || '').includes('require-trusted-types-for'), false);

  const ardHeaders = cfg.headers.find((h: any) => h.source === '/.well-known/ard.json')?.headers ?? [];
  const ardHeaderMap = new Map(ardHeaders.map((h: any) => [h.key, h.value]));
  assert.equal(ardHeaderMap.get('Content-Type'), 'application/ard+json; charset=utf-8');
  assert.equal(ardHeaderMap.get('Access-Control-Allow-Origin'), '*');
});

test('index.html has bounded crossorigin preconnects, critical Latin font preload, and navbar logo WebP is under 8 KiB', async () => {
  const html = await fs.readFile(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
  const preconnects = html.match(/rel="preconnect"/g) ?? [];
  assert.ok(preconnects.length >= 2 && preconnects.length <= 4, `Expected <= 4 preconnects, got ${preconnects.length}`);
  assert.match(html, /rel="preconnect" href="https:\/\/s4\.anilist\.co" crossorigin/);
  assert.match(html, /rel="preconnect" href="https:\/\/wsrv\.nl" crossorigin/);
  assert.match(html, /rel="preload" href="\/assets\/fonts\/geist-latin-wght-normal\.woff2" as="font" type="font\/woff2" crossorigin/);

  const webpStat = await fs.stat(path.join(FRONTEND_DIR, 'public/assets/branding/7anime-logo.webp'));
  const pngStat = await fs.stat(path.join(FRONTEND_DIR, 'public/assets/branding/7anime-logo.png'));
  assert.ok(webpStat.size < 8 * 1024, `Expected WebP logo < 8 KiB, got ${webpStat.size}`);
  assert.ok(pngStat.size > 0, 'Original PNG logo must remain as fallback');

  const logoTsx = await fs.readFile(path.join(FRONTEND_DIR, 'src/components/common/Logo.tsx'), 'utf8');
  assert.match(logoTsx, /\/assets\/branding\/7anime-logo\.webp/);
  assert.match(logoTsx, /fetchPriority=\{priority \? 'high' : undefined\}/);
  assert.match(logoTsx, /loading=\{priority \? 'eager' : 'lazy'\}/);
  assert.match(logoTsx, /decoding="async"/);
});

test('HomePage, MediaCarousel, AnimeCard, and Supabase enforce LCP, ARIA, wsrv.nl fallback, and guest bundle deferral', async () => {
  const homeTsx = await fs.readFile(path.join(FRONTEND_DIR, 'src/pages/HomePage.tsx'), 'utf8');
  assert.match(homeTsx, /loadedSlides\.includes\(idx\)/);
  assert.match(homeTsx, /const isFirstSlide = idx === 0;/);
  assert.match(homeTsx, /viewAllAriaLabel="View all popular anime"/);
  assert.match(homeTsx, /viewAllAriaLabel="View all movies"/);
  assert.match(homeTsx, /viewAllAriaLabel=\{`View all \$\{selectedGenre\.toLowerCase\(\)\} anime`\}/);
  assert.match(homeTsx, /'View all newest anime'/);
  assert.match(homeTsx, /thumbnail:\s*a\.poster \|\| a\.banner/);

  const carouselTsx = await fs.readFile(path.join(FRONTEND_DIR, 'src/components/MediaCarousel.tsx'), 'utf8');
  assert.doesNotMatch(carouselTsx, /<div className="carousel-edge-nav"\s+aria-hidden="true"/);
  assert.match(carouselTsx, /<ChevronLeft size=\{18\} aria-hidden="true" \/>/);
  assert.match(carouselTsx, /disabled=\{!canNext\}/);
  assert.match(carouselTsx, /tabIndex=\{canNext \? undefined : -1\}/);

  const supabaseTs = await fs.readFile(path.join(FRONTEND_DIR, 'src/services/supabase.ts'), 'utf8');
  assert.match(supabaseTs, /import\('@supabase\/supabase-js'\)/);
  assert.match(supabaseTs, /export function hasStoredSupabaseSession/);

  const appCtx = await fs.readFile(path.join(FRONTEND_DIR, 'src/context/AppContext.tsx'), 'utf8');
  const stripNonPkceIdx = appCtx.indexOf('if (hasSensitiveQueryParams && !hasPkceCode)');
  const getClientCallbackIdx = appCtx.indexOf('if (hasPkceCode || hasSupabaseHashCallback)');
  const attachIdx = appCtx.indexOf('attachSupabaseAuthListener(sb);', getClientCallbackIdx);
  const getSessionIdx = appCtx.indexOf('sb.auth.getSession()', getClientCallbackIdx);
  const clearPkceIdx = appCtx.indexOf('if (hasPkceCode) {', getSessionIdx);
  assert.ok(stripNonPkceIdx > 0 && getClientCallbackIdx > stripNonPkceIdx);
  assert.ok(attachIdx > getClientCallbackIdx && getSessionIdx > attachIdx && clearPkceIdx > getSessionIdx);
  assert.match(appCtx, /let listenerAttached = false;/);
  assert.match(appCtx, /hasStoredSupabaseSession\(\)/);

  const animeCard = await fs.readFile(path.join(FRONTEND_DIR, 'src/components/AnimeCard.tsx'), 'utf8');
  assert.match(animeCard, /getOptimizedCoverProps/);
  assert.match(animeCard, /onError=\{handlePosterError\}/);

  const optimizeTs = await fs.readFile(path.join(FRONTEND_DIR, 'src/utils/optimizeImage.ts'), 'utf8');
  assert.match(optimizeTs, /https:\/\/wsrv\.nl\/\?url=/);
  assert.match(optimizeTs, /&output=webp&q=/);
  assert.match(optimizeTs, /img\.src = rawOriginalUrl/);
});

test('Website entry Cloudflare Turnstile gate, Vercel API proxy, ResetPasswordPage route, and recovery handling are wired cleanly', async () => {
  const vercelRaw = await fs.readFile(path.join(REPO_ROOT, 'vercel.json'), 'utf8');
  const vercelCfg = JSON.parse(vercelRaw);
  const globalHeaders = vercelCfg.headers.find((h: any) => h.source === '/(.*)')?.headers ?? [];
  const csp = String(
    globalHeaders.find((h: any) => h.key === 'Content-Security-Policy-Report-Only')?.value ?? ''
  );
  assert.match(csp, /https:\/\/challenges\.cloudflare\.com/);
  const apiRewrite = vercelCfg.rewrites.find((r: any) => r.source === '/api/:path*');
  assert.equal(apiRewrite?.destination, 'https://sevenanime-new.onrender.com/api/:path*');

  const appTsx = await fs.readFile(path.join(FRONTEND_DIR, 'src/App.tsx'), 'utf8');
  assert.match(appTsx, /<EntryVerificationGate>/);
  assert.match(appTsx, /path="\/reset-password"/);
  assert.match(appTsx, /path="\/update-password"/);

  const turnstileSvc = await fs.readFile(
    path.join(FRONTEND_DIR, 'src/services/turnstile.ts'),
    'utf8'
  );
  assert.match(turnstileSvc, /https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/);

  const turnstileTsx = await fs.readFile(
    path.join(FRONTEND_DIR, 'src/components/auth/TurnstileWidget.tsx'),
    'utf8'
  );
  assert.match(turnstileTsx, /TURNSTILE_SCRIPT_SRC/);
  assert.match(turnstileTsx, /expired-callback/);
  assert.match(turnstileTsx, /error-callback/);

  const gateTsx = await fs.readFile(
    path.join(FRONTEND_DIR, 'src/components/auth/EntryVerificationGate.tsx'),
    'utf8'
  );
  assert.match(gateTsx, /<TurnstileWidget[\s\S]*action="site_entry"/);
  assert.match(gateTsx, /7anime:clearance-required/);

  const dialogsTsx = await fs.readFile(path.join(FRONTEND_DIR, 'src/components/Dialogs.tsx'), 'utf8');
  assert.doesNotMatch(dialogsTsx, /<TurnstileWidget/);
  assert.match(dialogsTsx, /\/reset-password/);

  const resetTsx = await fs.readFile(
    path.join(FRONTEND_DIR, 'src/pages/ResetPasswordPage.tsx'),
    'utf8'
  );
  assert.match(resetTsx, /emailAuth\.updatePassword/);
  assert.match(resetTsx, /emailAuth\.requestPasswordReset/);
  assert.doesNotMatch(resetTsx, /<TurnstileWidget/);

  const appCtx = await fs.readFile(path.join(FRONTEND_DIR, 'src/context/AppContext.tsx'), 'utf8');
  assert.match(appCtx, /hashParams/);
  assert.match(appCtx, /otp_expired/);
  assert.match(appCtx, /setRecoveryError/);
});
