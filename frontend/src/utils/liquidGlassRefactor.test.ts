import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FONT_OPTIONS, getFontOption } from './fontPreferences.ts';
import { getDeterministicMoodRgb } from './colorExtract.ts';
import { SERVER_DESCRIPTORS, ORDERED_SERVER_IDS } from '../services/player/providerCapabilities.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, '..');

test('Font switcher exposes all 5 modern typeface choices cleanly', () => {
  assert.equal(FONT_OPTIONS.length, 5);
  const labels = FONT_OPTIONS.map((f) => f.label);
  assert.ok(labels.some((l) => l.includes('Plus Jakarta Sans')));
  assert.ok(labels.some((l) => l.includes('Space Grotesk')));
  assert.ok(labels.some((l) => l.includes('Sora')));
  assert.ok(labels.some((l) => l.includes('Zen Kaku Gothic New')));
  assert.ok(labels.some((l) => l.includes('JetBrains Mono')));
  assert.equal(getFontOption('jakarta').id, 'jakarta');
});

test('Dominant mood fallback produces valid RGB triplet strings', () => {
  const rgb = getDeterministicMoodRgb('https://example.com/poster-1.jpg');
  assert.match(rgb, /^\d{1,3},\s\d{1,3},\s\d{1,3}$/);
});

test('Watch server descriptors strictly use generic Server 1..N labels without leaking provider names', () => {
  const forbidden = /(MegaPlay|ZokoAnime|AniVault|NXsha|AnimeHeaven|DesiDub)/i;
  for (const id of ORDERED_SERVER_IDS) {
    const desc = SERVER_DESCRIPTORS[id];
    assert.match(desc.label, /^Server \d+$/);
    assert.doesNotMatch(desc.label, forbidden);
    assert.doesNotMatch(desc.shortDescription, forbidden);
  }
});

test('Top navbar removes Watch Together and filters Bell alerts to subscribed anime only', async () => {
  const headerSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/SiteHeader.tsx'), 'utf8');
  const navBlockMatch = headerSrc.match(/const navLinks = \[([\s\S]*?)\];/);
  assert.ok(navBlockMatch, 'navLinks block should exist');
  assert.doesNotMatch(navBlockMatch[1], /watch-together|watchTogether/);
  assert.match(headerSrc, /subscribedNotifications\s*=\s*notifications\.filter/);
  assert.match(headerSrc, /subscribedIds\.includes\(Number\(n\.anilistId\)\)/);
  assert.match(headerSrc, /sitebar__active-pill/);
});

test('HomePage removes MAL/AniList badges, locks Weekly headings, and mounts UpcomingCarousel', async () => {
  const homeSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/HomePage.tsx'), 'utf8');
  assert.doesNotMatch(homeSrc, /AniListMark|MyAnimeListMark|top-source/);
  assert.doesNotMatch(homeSrc, /animeTfOpen|movieTfOpen/);
  assert.doesNotMatch(homeSrc, /Today&apos;s Schedule/);
  assert.match(homeSrc, /<UpcomingCarousel/);
});

test('AnimeDetailPage and WatchAnimeMeta hide MAL and AniList external badge buttons', async () => {
  const detailSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/AnimeDetailPage.tsx'), 'utf8');
  const watchMetaSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/WatchAnimeMeta.tsx'), 'utf8');
  assert.doesNotMatch(detailSrc, /AniListMark|MyAnimeListMark/);
  assert.doesNotMatch(watchMetaSrc, /AniListMark|MyAnimeListMark/);
  assert.match(watchMetaSrc, /<CrystalGlassButton/);
});

test('AnimeCard removes glass hover sheen/overlay and preserves tightly bounded glow & clearlogos', async () => {
  const cardSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/AnimeCard.tsx'), 'utf8');
  const lgCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/liquid-glass.css'), 'utf8');
  const posterCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/poster-card.css'), 'utf8');
  assert.match(cardSrc, /cov-clearlogo/);
  assert.match(cardSrc, /memo\(/);
  assert.doesNotMatch(cardSrc, /poster-clip__sheen/);
  assert.doesNotMatch(lgCss, /poster-clip__sheen/);
  assert.doesNotMatch(posterCss, /\.poster-clip::after/);
  assert.match(cardSrc, /--card-mood/);
  assert.match(lgCss, /0 0 1[2-8]px/);
});

test('LibraryStatusTrigger integrates GlassActionButton core with async commitAnimeStatus across save categories', async () => {
  const triggerSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/LibraryStatusTrigger.tsx'), 'utf8');
  const appCtxSrc = await fs.readFile(path.join(FRONTEND_SRC, 'context/AppContext.tsx'), 'utf8');
  assert.match(triggerSrc, /<GlassActionButton/);
  assert.match(triggerSrc, /commitAnimeStatus\(routeId, stagedStatus, anime\)/);
  assert.match(triggerSrc, /pendingLabel="Saving"/);
  assert.match(triggerSrc, /watching/);
  assert.match(triggerSrc, /plan/);
  assert.match(triggerSrc, /completed/);
  assert.match(triggerSrc, /on_hold/);
  assert.match(triggerSrc, /dropped/);
  assert.match(appCtxSrc, /commitAnimeStatus:\s*\(/);
});

test('Hero Play and Info buttons use CrystalGlassButton without black WebGL fill and preserve CORS hero artwork', async () => {
  const homeSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/HomePage.tsx'), 'utf8');
  const glassBtnSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/liquid-glass/glass-button.tsx'), 'utf8');
  const optimizeSrc = await fs.readFile(path.join(FRONTEND_SRC, 'utils/optimizeImage.ts'), 'utf8');
  assert.match(homeSrc, /<CrystalGlassButton[\s\S]*?variant="clear"[\s\S]*?transparency=\{0\.18\}[\s\S]*?iconPosition="start"[\s\S]*?pull=\{true\}/);
  assert.match(homeSrc, /<CrystalGlassButton[\s\S]*?variant="clear"[\s\S]*?size="icon"[\s\S]*?transparency=\{0\.18\}/);
  assert.match(glassBtnSrc, /export function CrystalGlassButton/);
  assert.match(glassBtnSrc, /--lg-btn-alpha/);
  assert.match(glassBtnSrc, /--lg-btn-tint-rgb/);
  assert.match(glassBtnSrc, /--lg-btn-blur/);
  assert.match(glassBtnSrc, /--lg-ptr-x/);
  assert.match(glassBtnSrc, /--lg-ptr-y/);
  assert.match(glassBtnSrc, /--lg-pull-x/);
  assert.match(glassBtnSrc, /--lg-pull-y/);
  assert.match(glassBtnSrc, /--lg-pull-sx/);
  assert.match(glassBtnSrc, /--lg-pull-sy/);
  assert.match(glassBtnSrc, /startElasticPull/);
  assert.doesNotMatch(glassBtnSrc, /<GlassLayer|<canvas/);
  assert.doesNotMatch(homeSrc, /<ResilientImage[\s\S]*?crossOrigin="anonymous"/);
  assert.match(homeSrc, /buildBannerFallbackChain/);
  assert.match(optimizeSrc, /removeAttribute\('crossorigin'\)/);
});

test('Navbar GlassMenu & Hero triggers strip black WebGL canvas, render via CrystalGlassButton, and lock 42px/46px alignment', async () => {
  const headerSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/SiteHeader.tsx'), 'utf8');
  const glassMenuSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/liquid-glass/glass-menu.tsx'), 'utf8');
  const glassPopupSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/liquid-glass/glass-popup.tsx'), 'utf8');
  const glassDropdownSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/liquid-glass/glass-dropdown-menu.tsx'), 'utf8');
  const triggerSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/LibraryStatusTrigger.tsx'), 'utf8');
  const browseSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/BrowsePage.tsx'), 'utf8');
  const detailSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/AnimeDetailPage.tsx'), 'utf8');
  const playlistSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/WatchPlaylistPanel.tsx'), 'utf8');
  const librarySrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/LibraryPage.tsx'), 'utf8');
  const overlaySrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/player/PlayerOverlayControls.tsx'), 'utf8');
  const lgCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/liquid-glass.css'), 'utf8');
  const pagesCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/pages.css'), 'utf8');

  // All 3 right-side navbar controls (Bell, More, Profile) use unified GlassMenu with zero WebGL canvas
  const glassMenuMatches = headerSrc.match(/<GlassMenu tempo="quick"/g) ?? [];
  assert.equal(glassMenuMatches.length, 3);
  assert.match(headerSrc, /<GlassMenuTrigger[\s\S]*?!w-\[36px\] !h-\[36px\][\s\S]*?md:!w-\[42px\] md:!h-\[42px\]/);
  assert.match(headerSrc, /<GlassMenuTrigger[\s\S]*?yt-pmenu__trigger !h-\[36px\]/);
  assert.match(headerSrc, /optionsSubView/);
  assert.match(headerSrc, /lg-menu-drill-btn/);
  assert.match(headerSrc, /<CrystalGlassButton[\s\S]*?className="yt-signin !h-\[42px\]/);
  assert.doesNotMatch(headerSrc, /<GlassMenuContent[\s\S]*?className="[^"]*(?:yt-mmenu__panel|yt-pmenu__panel)/);
  assert.match(headerSrc, /lg-bell-popover/);
  assert.match(headerSrc, /prefetchRoute/);
  assert.match(glassMenuSrc, /render=\{[\s\S]*?<CrystalGlassButton/);
  assert.match(glassMenuSrc, /--lg-pour-origin-x/);
  assert.match(glassMenuSrc, /--lg-pour-origin-y/);
  assert.match(glassMenuSrc, /lg-single-glass-menu/);
  assert.match(glassMenuSrc, /lg-menu-subcontent/);
  assert.match(glassMenuSrc, /lg-menu-trigger/);
  assert.doesNotMatch(glassMenuSrc, /GlassPopupAnchor|GlassPopupSurface|useGlassPopup|data-glass-host/);
  assert.doesNotMatch(glassDropdownSrc, /data-glass-host/);
  // GlassPopupAnchor never mounts a <canvas> or registers trigger canvas
  const anchorSection = glassPopupSrc.slice(glassPopupSrc.indexOf('export function GlassPopupAnchor'));
  assert.doesNotMatch(anchorSection.slice(0, anchorSection.indexOf('export function GlassPopupText')), /<canvas|setTrigger/);
  assert.match(lgCss, /radial-gradient\(\s*circle at var\(--lg-ptr-x,\s*50%\) var\(--lg-ptr-y,\s*50%\)/);
  assert.match(lgCss, /380ms cubic-bezier\(0\.22,\s*1\.45,\s*0\.36,\s*1\)/);
  assert.match(lgCss, /@keyframes lg-crystal-rebound/);
  assert.match(lgCss, /@keyframes lg-single-menu-pour/);
  assert.match(lgCss, /@keyframes lg-single-menu-fold/);
  assert.match(lgCss, /@keyframes lg-dropdown-unfold/);
  assert.match(lgCss, /@keyframes lg-trigger-crystal-ripple/);
  assert.match(lgCss, /\.spot-hero-actions:has\(\.lg-crystal-btn:hover\)/);
  assert.match(lgCss, /\.sitebar \.lg-menu-trigger\[aria-expanded='true'\]/);
  assert.match(lgCss, /\.spot-hero-play[\s\S]*?height:\s*46px !important/);
  assert.match(lgCss, /\.detail-hero-actions \.detail-hero-watch-btn[\s\S]*?height:\s*46px !important/);
  assert.match(lgCss, /\.spot-nav \.spot-nav-btn[\s\S]*?width:\s*40px !important;\s*height:\s*40px !important/);
  assert.match(lgCss, /\.lg-crystal-btn--icon[\s\S]*?aspect-ratio:\s*1 \/ 1 !important/);
  assert.match(lgCss, /min-width:\s*240px !important/);
  assert.match(lgCss, /max-width:\s*min\(340px,\s*calc\(100vw - 32px\)\)/);
  assert.match(lgCss, /min-width:\s*244px !important/);
  assert.match(headerSrc, /side="bottom"/);
  assert.match(headerSrc, /sideOffset=\{bellSideOffset\}/);
  assert.match(headerSrc, /sideOffset=\{profileSideOffset\}/);
  assert.match(headerSrc, /collisionPadding=\{16\}/);
  assert.match(headerSrc, /<GlassMenuSubContent[\s\S]*?side="left"/);
  assert.match(triggerSrc, /<CrystalGlassButton/);
  assert.match(triggerSrc, /<GlassDropdownMenu frosted tempo="quick"/);
  assert.match(triggerSrc, /side="bottom"\s+align="start"\s+sideOffset=\{10\}\s+collisionPadding=\{16\}/);
  assert.match(triggerSrc, /triggerLiquidShockwave\(triggerEl \?\? panelRef\.current, '255, 255, 255'\)/);
  assert.match(triggerSrc, /sweep=\{false\}/);
  assert.doesNotMatch(triggerSrc, /statusMeta\.label\} ✓|Saved ✓|Failed, retry/);
  assert.doesNotMatch(triggerSrc, /!w-\[264px\]/);
  assert.match(triggerSrc, /destructive/);
  assert.match(detailSrc, /detail-hero-synopsis-wrap[\s\S]*?detail-hero-syn-toggle[\s\S]*?<\/div>[\s\S]*?detail-hero-actions/);
  assert.match(detailSrc, /<CrystalGlassButton[\s\S]*?className="detail-hero-watch-btn/);
  assert.match(detailSrc, /className="ep-toolbar"/);
  assert.match(detailSrc, /className="ep-canon-filters"/);
  assert.match(pagesCss, /\.detail-hero-syn-toggle[\s\S]*?display:\s*block;\s*width:\s*fit-content;\s*margin:\s*6px 0 16px 0;/);
  assert.match(pagesCss, /\.ep-toolbar \.watch-pill[\s\S]*?height:\s*36px !important/);
  assert.match(pagesCss, /\.detail-sidebar-meta[\s\S]*?border-radius:\s*16px/);
  assert.match(pagesCss, /border-bottom:\s*1px solid rgba\(255,\s*255,\s*255,\s*0\.08\)/);
  assert.match(browseSrc, /<GlassDropdownMenu>/);
  assert.match(detailSrc, /<GlassDropdownMenu>/);
  assert.match(playlistSrc, /<GlassDropdownMenu>/);
  assert.match(librarySrc, /<GlassDropdownMenu>/);
  assert.match(overlaySrc, /<GlassDropdownMenu/);
});

test('Footer removes Watch Together, HomePage locks Newest Comments, UpcomingCarousel uses compact hero spotlight, and mobile navbar floats as capsule', async () => {
  const headerSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/SiteHeader.tsx'), 'utf8');
  const footerIdx = headerSrc.indexOf('export const SiteFooter');
  assert.ok(footerIdx >= 0);
  const footerSrc = headerSrc.slice(footerIdx);
  assert.doesNotMatch(footerSrc, /watch-together|watchTogether/);

  const homeSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/HomePage.tsx'), 'utf8');
  assert.doesNotMatch(homeSrc, /commentTab|setCommentTab/);
  assert.match(homeSrc, /t\('home\.newest'\)/);

  const upcomingSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/UpcomingCarousel.tsx'), 'utf8');
  const lgCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/liquid-glass.css'), 'utf8');
  const layoutCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/layout.css'), 'utf8');
  const profileSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/ProfilePage.tsx'), 'utf8');
  const profileCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/profile.css'), 'utf8');
  assert.match(upcomingSrc, /useAnimeClearLogo/);
  assert.match(upcomingSrc, /lg-upcoming__clearlogo/);
  assert.match(upcomingSrc, /<CrystalGlassButton/);
  assert.match(upcomingSrc, /onTouchStart/);
  assert.match(upcomingSrc, /UPCOMING ANIME/);
  assert.match(upcomingSrc, /Coming soon to 7anime/);
  assert.match(upcomingSrc, /lg-upcoming__poster-badge/);
  assert.match(lgCss, /min-height:\s*340px/);
  assert.match(lgCss, /min-height:\s*295px/);
  assert.match(lgCss, /padding-right:\s*112px/);
  assert.match(lgCss, /width:\s*40px !important;\s*height:\s*40px !important/);
  assert.match(lgCss, /width:\s*34px !important;\s*height:\s*34px !important/);
  assert.match(lgCss, /@media \(max-width:\s*768px\)[\s\S]*?width:\s*36px !important;\s*height:\s*36px !important/);
  assert.match(layoutCss, /@media \(max-width:\s*768px\)/);
  assert.match(layoutCss, /width:\s*min\(92vw,\s*440px\);\s*height:\s*60px/);
  assert.match(layoutCss, /rgba\(12,\s*15,\s*24,\s*0\.54\)/);
  assert.match(layoutCss, /rgba\(14,\s*17,\s*26,\s*0\.72\)/);
  assert.match(layoutCss, /padding-bottom:\s*calc\(88px \+ env\(safe-area-inset-bottom,\s*0px\)\)/);
  assert.match(profileSrc, /pf-banner-strip/);
  assert.match(profileSrc, /pf-profile-body/);
  assert.match(profileCss, /height:\s*clamp\(160px,\s*18vw,\s*220px\)/);
  assert.match(profileCss, /height:\s*120px/);
});

test('Luminous glass buttons, hidden-scrollbar dropdowns, 2.2s splash, hero fallback, and zero native selects are enforced', async () => {
  const lgCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/liquid-glass.css'), 'utf8');
  const homeCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/home.css'), 'utf8');
  const homeSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/HomePage.tsx'), 'utf8');
  const settingsSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/SettingsPage.tsx'), 'utf8');
  const dialogsSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/Dialogs.tsx'), 'utf8');
  const docsSrc = await fs.readFile(path.join(FRONTEND_SRC, 'pages/DocsPages.tsx'), 'utf8');
  const searchSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/SearchModal.tsx'), 'utf8');
  const appSrc = await fs.readFile(path.join(FRONTEND_SRC, 'App.tsx'), 'utf8');
  const layoutCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/layout.css'), 'utf8');
  const playerSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/GlassPlayer.tsx'), 'utf8');
  const overlaySrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/player/PlayerOverlayControls.tsx'), 'utf8');
  const playerCss = await fs.readFile(path.join(FRONTEND_SRC, 'styles/glassplayer.css'), 'utf8');
  const cardSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/AnimeCard.tsx'), 'utf8');
  const colorSrc = await fs.readFile(path.join(FRONTEND_SRC, 'utils/colorExtract.ts'), 'utf8');
  const skeletonsSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/Skeletons.tsx'), 'utf8');
  const splashSrc = await fs.readFile(path.join(FRONTEND_SRC, 'components/liquid-glass/LiquidSplash.tsx'), 'utf8');
  const emailAuthSrc = await fs.readFile(path.join(FRONTEND_SRC, 'services/emailAuth.ts'), 'utf8');

  assert.match(lgCss, /scrollbar-width:\s*none/);
  assert.match(lgCss, /max-height:\s*min\(320px,\s*calc\(100vh - 160px\)\)/);
  assert.match(lgCss, /brightness\(1\.1[68]\)/);
  assert.match(lgCss, /@keyframes lg-skeleton-wave/);
  assert.match(lgCss, /html\[data-lg-entered='1'\]/);
  assert.doesNotMatch(lgCss, /\.spot-nav \.spot-nav-btn(?::hover)?::after/);
  assert.match(homeCss, /is-poster-fallback/);
  assert.match(homeCss, /content-visibility:\s*auto/);
  assert.match(homeSrc, /failedHeroSlides/);

  assert.match(skeletonsSrc, /lg-skeleton-surface/);
  assert.match(skeletonsSrc, /DetailPageSkeleton/);
  assert.match(skeletonsSrc, /WatchPageSkeleton/);
  assert.match(splashSrc, /dataset\.lgEntered\s*=\s*'1'/);
  assert.match(splashSrc, /lg-splash__prism/);
  assert.match(splashSrc, /1700/);
  assert.match(splashSrc, /2200/);
  assert.doesNotMatch(splashSrc, /SPLASH_SESSION_KEY/);

  assert.doesNotMatch(settingsSrc, /<select\b/);
  assert.doesNotMatch(dialogsSrc, /<select\b/);
  assert.doesNotMatch(docsSrc, /<select\b/);
  assert.match(settingsSrc, /<GlassDropdownMenu>/);
  assert.match(searchSrc, /webkitSpeechRecognition/);
  assert.match(searchSrc, /Listening\.\.\./);
  assert.match(appSrc, /<DynamicIsland\s*\/>/);
  assert.match(layoutCss, /background:\s*var\(--bg-grad\),\s*rgb\(var\(--c-bg\)\)/);
  assert.match(homeCss, /background:\s*var\(--bg-grad\),\s*rgb\(var\(--c-bg\)\)/);
  assert.match(emailAuthSrc, /client\.auth\.signInWithPassword/);
  assert.match(emailAuthSrc, /client\.auth\.signUp/);
  assert.match(emailAuthSrc, /client\.auth\.resetPasswordForEmail/);

  // Adaptive fit-to-video player & compact mobile controls
  assert.match(playerSrc, /--player-aspect-ratio/);
  assert.match(playerSrc, /videoElement\.videoWidth/);
  assert.match(playerCss, /aspect-ratio:\s*var\(--player-aspect-ratio,\s*16 \/ 9\)/);
  assert.match(playerCss, /max-height:\s*min\(80vh,\s*760px\)/);
  assert.match(playerCss, /width:\s*42px;\s*height:\s*42px/);
  assert.match(playerCss, /width:\s*28px;\s*height:\s*28px/);

  // Centered 26px avatar inside 36px mobile profile circle + 38px mobile hero buttons + cover fallback
  assert.match(lgCss, /\.sitebar \.yt-pmenu__trigger \.avatar-badge-container[\s\S]*?width:\s*26px !important;\s*height:\s*26px !important/);
  assert.match(lgCss, /@media \(max-width:\s*768px\)[\s\S]*?\.spot-hero-play[\s\S]*?height:\s*38px !important/);
  assert.match(homeSrc, /referrerPolicy="no-referrer"/);
  assert.match(homeSrc, /<ResilientImage/);
  assert.doesNotMatch(cardSrc, /useDominantColor/);
  assert.match(cardSrc, /getDeterministicMoodRgb/);
  assert.match(homeSrc, /useDominantColor\(currentBanner,\s*true\)/);
  assert.match(colorSrc, /failedMoodUrls/);
  assert.match(colorSrc, /sessionStorage/);

  // Desktop "All settings & Ambient >" transitions cleanly into a portaled modal in normal & fullscreen modes
  assert.match(overlaySrc, /renderAdvancedSettingsLayer/);
  assert.match(overlaySrc, /openAllSettingsPanel/);
  assert.match(overlaySrc, /variant=\{useMobileSheet \? 'sheet' : 'desktop-portal'\}/);
  assert.match(playerSrc, /menuOpenedAtRef/);
  assert.match(playerSrc, /shouldDismissPlayerMenuOnPointerDown/);
  assert.match(playerCss, /\.gp-invideo-settings\.is-desktop-portal\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?z-index:\s*10050;/);
  assert.match(playerCss, /\.gp-desktop-settings-scrim\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?z-index:\s*10049;/);
});
