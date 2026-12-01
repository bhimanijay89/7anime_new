# 7Anime — Production Performance Optimization & Universal Episode Synchronization Report

## A. Identified Performance & Architecture Root Causes

Before modifications, inspection and live builds of `E:\7ANIME_NEW` revealed these primary bottlenecks across frontend, backend, and episode synchronization:

1. **Monolithic Initial JS & CSS Payloads (`frontend/`)**:
   - `frontend/src/App.tsx` eagerly imported all 18 route pages and overlays into a single `index` bundle (`2,585,079 B` raw / `653.93 KB` gzip), including Watch-page streaming player + `youtube-ambientlight` (`373 KB` source) and `@supabase/supabase-js`.
   - `frontend/src/data/catalogService.ts` eagerly imported 7 static legacy JSON files (`1,175,258 B` raw across `homeFeed.json`, `catalog.json`, `asset-manifest.json`, `social.json`, `spotlight.json`, `facets.json`, `latestEpisodes.json`) because `AppContext`, `HomePage`, `BrowsePage`, `GenresPage`, and `AnimeCard` imported lightweight helpers from it.
   - `frontend/src/i18n/translations.ts` eagerly bundled `extracted-locales.json` (`180.8 KB`) on initial load even for `en-US` sessions.
   - `frontend/src/styles/index.css` eagerly loaded all 11 CSS files (`155,506 B` raw / `30.42 KB` gzip, measured `77.7%` unused CSS on `/`), including Watch-only `glassplayer.css` (`48.2 KB`) and Account/Profile-only `profile.css` (`16.0 KB`), plus duplicate external Google Fonts stylesheets in `frontend/index.html` alongside self-hosted `@font-face` fonts in `fonts.css`.
2. **HomePage Critical Path Blocking & Image Bloat**:
   - `HomePage.tsx` gated `isLoading` on `Promise.allSettled([AniListService.getHomepageFeed(), apiClient.getRecentAiring(1, 12)])`, causing cold-start backend latency to stall above-the-fold hero & rail rendering.
   - Duplicate hero logo fetches occurred between `getBatchLogos(ids)` and `getLogo(activeSlide.id)` on initial mount; spotlight rendered all slides eagerly along with a duplicate `.spot-ambient-image` banner `<img />` and zero `fetchPriority="high"` hints.
   - `frontend/src/services/anilist/normalizers.ts` preferred `coverImage.extraLarge` for every card poster, and `TmdbProvider` requested `original` resolution logos/backdrops and `w780` posters.
3. **Backend Cache, Networking & Resolver Bottlenecks (`backend/`)**:
   - `RedisCacheService.get()` skipped L1 memory checks, timed out for 3.5s per call when Upstash Redis was unreachable without circuit-breaker cooldown (causing ~255s run times on `episode-resolver.test.ts`), and `set()` sent URL-encoded GET commands that risk URL length limits on large catalogues.
   - Unbounded `MemoryCacheService` maps had no `maxEntries` LRU eviction; legacy `redisCache.del()` / `cacheManager.delete()` purges ran synchronously/redundantly on reads.
   - `TmdbProvider` created per-request unpooled HTTPS sockets and DNS lookups instead of sharing a `keepAlive` agent + DNS cache + `tmdbBreaker`, while `AnimeController.getWeeklySchedule` embedded unquantized second-precision `Date.now()` timestamps into cache keys when `start`/`end` were omitted.
   - `httpCacheMiddleware` serialized JSON twice (`JSON.stringify` for ETag + `res.json`), responses lacked gzip compression, `LogoResolverService.resolveBatchLogos` made N separate AniList GraphQL calls, `EpisodeResolverService` serialized independent external calls, and `supabaseService.verifyUserToken` lacked short-lived verification caching.
4. **Episode Availability & Notification Gap**:
   - Upcoming/airing episodes depended solely on upstream metadata sync delays; no durable schedule watcher, conservative HLS availability verifier, decoupled catalog insertion (`playback_available = false`), or idempotent episode release notification table existed.

---

## B. Implemented Performance Optimizations

### Frontend (`frontend/`)
- **Route & Overlay Code Splitting (`frontend/src/App.tsx`, `frontend/vite.config.ts`)**:
  - Converted non-home routes (`BrowsePage`, `SchedulePage`, `LatestPage`, `GenresPage`, `LibraryPage`, `WatchTogetherPage`, `LeaderboardPage`, `AnimeDetailPage`, `WatchPage`, `SettingsPage`, `ProfilePage`, `DocsPages`) to `React.lazy` + `<Suspense>` with a dark glass `RouteFallback`.
  - Lazy-mounted overlays (`SearchModal`, `ChatDrawer`, `AuthModal`, `ReportModal`, `RequestAnimeDialog`) on first open via `useMountedOnce`.
  - Added Rolldown `manualChunks` in `frontend/vite.config.ts` isolating `vendor-react`, `vendor-supabase`, `vendor-ambilight`, and `vendor-icons`.
- **Static Data & Locale Splitting (`frontend/src/data/catalogHelpers.ts`, `frontend/src/i18n/translations.ts`, `frontend/src/context/AppContext.tsx`)**:
  - Extracted `FACETS`, `getDisplayTitle`, `INITIAL_COMMUNITY_THREADS`, and `INITIAL_WATCH_ROOMS` into lightweight `catalogHelpers.ts` (zero static catalog JSON dependency); `AppContext` dynamically imports `INITIAL_CHAT_MESSAGES` from `catalogService.ts` only when `chatOpen` becomes `true`.
  - Replaced eager import of `extracted-locales.json` in `translations.ts` with on-demand `ensureLocaleLoaded(locale)` triggered only when `locale !== 'en-US'`.
- **Route CSS & Critical Path (`frontend/src/styles/index.css`, `home.css`, `index.html`, `HomePage.tsx`, `apiClient.ts`)**:
  - Moved `@import "../styles/glassplayer.css"` into `WatchPage.tsx` and `@import "../styles/profile.css"` into `ProfilePage.tsx` and `AccountSection.tsx`.
  - Removed redundant external `fonts.googleapis.com` links from `frontend/index.html` and updated the pre-paint theme script to read `7anime:theme:v1`.
  - Added `content-visibility: auto; contain-intrinsic-size: 0 380px` on below-the-fold `.community-section` and `.home-latest-feed` in `home.css`.
  - Decoupled `HomePage.loadFeed()` so `AniListService.getHomepageFeed()` renders immediately without blocking on `apiClient.getRecentAiring`; prevented duplicate active-slide `getLogo` calls while `getBatchLogos` is pending; applied `fetchPriority="high"` + `decoding="sync"` on slide `0`, `loading="lazy"` on inactive slides, and poster fallback on blurred `.spot-ambient-image`.
  - Added `AbortController` timeouts to `apiClient.safeFetch` and removed legacy per-read `cacheManager.delete(...)` calls.
- **Render, Input & Storage Hygiene (`AppContext.tsx`, `BrowsePage.tsx`, `SearchModal.tsx`, `memoryLruCache.ts`, `normalizers.ts`, `frontend/vercel.json`)**:
  - Memoized `AppContext` provider `value` (`useMemo`), debounced `library` `localStorage` persistence (400ms), replaced `JSON.stringify` byte sizing in `MemoryLruCache.estimateSize` with a bounded O(1) structural estimator, added 280ms debounced search + stale-response guards to `BrowsePage.tsx` and `SearchModal.tsx`, preferred AniList `large` posters on cards (`extraLarge` retained on `cover`), and added immutable `/assets/(.*)` cache headers in `frontend/vercel.json`.

### Backend (`backend/`)
- **L1/L2 Cache Hardening (`memory-cache.service.ts`, `redis-cache.service.ts`)**:
  - Bounded `MemoryCacheService` with configurable `maxEntries` (default 2,000; 2,500 in `RedisCacheService`) and true LRU eviction.
  - Updated `RedisCacheService.get()` to check L1 first and warm L1 (15m) on Redis hits; switched `set()` to Upstash REST `POST` JSON command payloads; added 60s failure cooldown (`REDIS_COOLDOWN_MS`) on unreachable/timeout/5xx errors; removed legacy `redisCache.del()` calls from resolver hot paths.
- **HTTP, Compression & Auth (`httpCache.middleware.ts`, `server.ts`, `anime.controller.ts`, `supabase.service.ts`)**:
  - Updated `httpCacheMiddleware` to reuse the serialized JSON string on Express responses (`'app' in res`), eliminating double `JSON.stringify` per cacheable JSON response while preserving ETag / `304 Not Modified`.
  - Added zero-dependency gzip compression middleware (`node:zlib`) in `backend/src/server.ts` for payloads >= 1 KB when `Accept-Encoding` includes `gzip`.
  - Quantized default `/api/anime/schedule` timestamps to 5-minute buckets (`300s`); added a 60s hashed token verification cache (`sha256`, `maxEntries = 500`) to `supabaseService.verifyUserToken`.
- **Provider & Resolver Parallelism (`tmdb.provider.ts`, `anilist.provider.ts`, `logo-resolver.service.ts`, `anime-resolver.service.ts`, `episode-resolver.service.ts`)**:
  - Added shared `keepAlive: true` HTTPS connection pooling + 10-minute DNS cache + `tmdbBreaker.execute` in `TmdbProvider`; deduplicated `getTvDetails` / `getMovieDetails` via `redisCache.getOrSet`; sized TMDB URLs to `w500` (logos/posters) and `w1280` (backdrops).
  - Added batch `AniListProvider.getMediaByIds` (`Page { media(id_in: ...) }`) used by `LogoResolverService.resolveBatchLogos`.
  - Parallelized `ArtworkResolverService`, TMDB rating, and MAL rating in `AnimeResolverService.resolveMedia`, and external IDs, MAL details, and filler classification in `EpisodeResolverService.resolveEpisodes`.

---

## C. Schedule-Driven Universal Episode Synchronization Architecture

```mermaid
flowchart LR
  AL["AniList airingSchedules\n(Global Window: -12h to +48h)"] --> SS["EpisodeSyncService\n.syncAiringSchedules()"]
  SS -->|"Upsert (anilist_id, season_number, episode_number)"| DB[("Durable Store:\nSupabase PostgreSQL or\nAtomic JSON File Store")]
  BOOT["Server Boot Recovery\n& 60s Worker Ticker"] --> CLAIM["Atomic Lock Claim\n(airing_at <= now & lock expired)"]
  DB --> CLAIM
  CLAIM -->|"Step 1: Immediate Visibility\n(Independent of HLS)"| CAT["Upsert Catalog Episode\n('Episode N' + Poster Fallback,\nplayback_available=false)"]
  CLAIM -->|"Step 2: Conservative Probe"| VER["HlsAvailabilityVerifier\n(AniVault zokoanime -> megaplay\nJSON hlsProxyUrl check)"]
  VER -->|"Available"| PUB["Mark verified_available &\nplayback_available=true"]
  PUB --> NOTIF["Emit At-Most-Once\nepisode_notifications\n(UNIQUE constraint)"]
  PUB --> INV["Invalidate Episodes &\nRecent Airing Cache"]
  VER -->|"Missing / Transient Error\n& retry_count < maxRetries"| RETRY["Schedule Exponential Backoff\n(2m -> 5m -> 10m ... up to 8h)"]
  VER -->|"Exhausted / Non-retryable"| TERM["Mark permanently_unavailable\n(No Infinite Loops)"]
```

### Core Guarantees & Design Choices
- **Universal Schedule Coverage**: `EpisodeSyncService.syncAiringSchedules` paginates AniList's global `airingSchedules` query (`-12h .. +48h`) across all eligible airing anime rather than any static show shortlist. Delayed airings (`airingAt` pushed forward) automatically reschedule pending jobs without premature release.
- **Canonical Identity & Season Matching**: Every schedule job, catalog row, and notification uses composite uniqueness `(anilist_id, season_number, episode_number)` via `deriveSyncSeasonNumber` + `makeEpisodeIdentityKey`.
- **Decoupled Catalog Visibility**: Once `airingAt <= now`, `catalog_episodes` immediately creates `"Episode N"` using anime banner/poster fallback art with `playback_available = false`. `EpisodeResolverService.resolveEpisodes` and `AnimeController.getRecentAiring` merge synced rows cleanly; `WatchPlaylistPanel` and `LatestPage` surface a `PROCESSING` indicator until playback is confirmed.
- **Conservative HLS Verification (`HlsAvailabilityVerifier`)**: Probes existing AniVault JSON endpoints (`/api/watch/zokoanime/...`, `/api/watch/megaplay/...`) without scraping HTML or introducing external providers. Missing streams or 5xx/timeouts trigger bounded exponential backoff retries.
- **Idempotent Notifications & User Alerts**: `episode_notifications` enforces `UNIQUE (anilist_id, season_number, episode_number)` so duplicate notifications never fire during retries or concurrent worker ticks. Authenticated users can persist anime release alert bells in `user_anime_alerts` (`/api/auth/alerts`), and anonymous users persist locally (`7anime:alerts:v1`) with visibility-aware Header Bell polling (`>= 5m`).
- **Dual Durable Storage (`EpisodeSyncStore`)**: Uses Supabase PostgreSQL via `SUPABASE_SERVICE_ROLE_KEY` when configured and migrated (`backend/src/db/episode-sync-migration.sql`), and automatically falls back to an atomic `temp -> rename` serialized JSON store (`backend/.data/episode-sync-state.json`) when unconfigured or in offline/test environments. Startup boot runs recovery over missed episodes while the server was stopped.

---

## D. Preserved Player & Application Behavior

- `GlassPlayer`, HLS.js 1.6.15 adaptive controller (`hlsLoader.ts`, `hlsAdaptive`), HTML5 `<video>`, custom ASS/VTT subtitle rendering, interactive progress tracking, Watch Together rooms, Discord Rich Presence, theme/settings persistence (`SettingsPage`), and the GPU WebGL2 YouTube Ambilight engine (`youtube-ambientlight` / `useLiveAmbient.ts`) remain intact and unaltered in core rendering logic.

---

## E. Measured Bundle, Network & Asset Metrics

| Artifact / Metric | Baseline (Before) | Optimized (After) | Measured Delta |
|---|---:|---:|---:|
| Initial App JS (`index-*.js`) | `2,585,079 B` (`653.93 kB` gzip) | `152,896 B` (`31.49 kB` gzip) | **`-94.1%` raw / `-95.2%` gzip** |
| Initial App CSS (`index-*.css`) | `155,506 B` (`30.42 kB` gzip) | `106,328 B` (`22.04 kB` gzip) | **`-31.6%` raw / `-27.5%` gzip** |
| Eager Legacy Catalog JSON on `/` | `1,175,258 B` (in `index`) | `0 B` on `/` (lazy `catalogService` chunk: `845,735 B` / `216.40 kB` gzip) | Deferred off critical path |
| Eager Locale JSON on `/` (`en-US`) | `180,800 B` (in `index`) | `0 B` on `/` (lazy `extracted-locales` chunk: `155,197 B` / `34.27 kB` gzip) | Deferred off critical path |
| Watch Player CSS (`glassplayer.css`) | In initial CSS | `WatchPage-*.css` (`34,724 B` / `6.67 kB` gzip) | Loaded only on Watch route |
| Google Fonts Stylesheets (`/` HTML) | 2 external `<link>`s | `0` (`self-hosted woff2` only) | Eliminated render-blocking font CSS |
| Backend `episode-resolver.test.js` runtime | `255s` (Redis timeout stalls) | `52s` (60s cooldown L1 failover) | **`-79.6%` wall-clock time** |
| Backend HTTP `/api/anime/trending` | Uncompressed, double JSON stringify | `Content-Encoding: gzip`, single-pass JSON, `ETag` + HTTP `304` verified | Verified on live Express server |

---

## F. Verification & Test Matrix

| Check / Suite | Command / Method | Result | Notes & Scope |
|---|---|---|---|
| Shared workspace build (`@7anime/shared`) | `npm run build --prefix E:\7ANIME_NEW\shared` | **PASS** | Ran cleanly after final edit (`exit 0`). |
| Backend TypeScript build (`tsc`) | `npm run build --prefix E:\7ANIME_NEW\backend` | **PASS** | Ran cleanly after final edit (`exit 0`). |
| Frontend lint (`oxlint`) | `npm run lint --prefix E:\7ANIME_NEW\frontend` | **PASS** | `0` errors across 123 files (`87` pre-existing React/unused warnings). |
| Frontend TypeScript + Vite build | `npm run build --prefix E:\7ANIME_NEW\frontend` | **PASS** | `tsc -b && vite build` succeeded cleanly (`2293` modules). |
| Backend Cache & HTTP Middleware suite | `node --test backend/dist/tests/cache-system.test.js` | **PASS (6/6)** | Covers ETag, 304, auth isolation, prefix delete, stampede dedupe, and bounded LRU eviction. |
| Backend Logo & Identity suite | `node --test backend/dist/tests/anime-logo-resolver.test.js` | **PASS (14/14)** | All 14 identity/cache isolation scenarios passed. |
| Backend Guaranteed Catalogue suite | `node --test backend/dist/tests/guaranteed-catalogue.test.js` | **PASS (20/20)** | All 20 multi-source & fallback catalogue scenarios passed in `2.85s`. |
| Backend Universal Episode Sync suite | `node --test backend/dist/tests/episode-sync.test.js` | **PASS (9/9)** | Mocked & temp-file durable tests: scheduling, immediate HLS, delayed HLS fallback (`Episode N` + poster), backoff limit, atomic concurrency lock, restart recovery, reschedule shift, notification idempotency, season separation, user alerts, and AniVault verifier. |
| Backend Live Episode Resolver suite | `node backend/dist/tests/episode-resolver.test.js` | **FAIL (9/10)** | Live integration test ran in `52s` (vs `255s` baseline). 9/10 passed; Scenario 1 (`Black Clover Season 2`, AniList `195604`) returned real aired count `8` / Next `Ep 9`, whereas the pre-existing test asserts a stale hardcoded count `=== 7`. |
| Frontend Player, Cache, Schedule & Utility unit tests | `node --experimental-strip-types --test frontend/src/**/*.test.ts` | **PASS (20/20 tests in 4 files); NOT RUN (8 extensionless TS files)** | `hlsAdaptive.test.ts`, `liveAmbient.test.ts`, `catalogFilter.test.ts`, and `libraryStore.test.ts` all passed (`20/20`). The remaining 8 `.test.ts` files use Vite extensionless relative imports and require a TS loader (`tsx`) not installed in the workspace. |
| Live Express & Headless Chrome E2E (`412x915`) | `verify_e2e.mjs` (CDP WebSocket against `chrome.exe` + `frontend/dist` + live `backend/dist/server.js`) | **PASS** | Verified `/api/anime/sync/status`, `/api/anime/notifications/recent`, `gzip` + `ETag` + `304`, `runtimeErrors: []`, `googleFontLinks: 0`, `/settings`, and `/anime/21?ep=1` (`hasPlayer: true`, `hasWebGL2: true`). |
| Supabase SQL Migration on Production DB | Dashboard execution | **NOT RUN** | Migration SQL authored cleanly in `backend/src/db/episode-sync-migration.sql`; awaiting operator execution in Supabase SQL Editor and `SUPABASE_SERVICE_ROLE_KEY` deployment secret. |

---

## G. Deployment & Migration Steps

1. **Apply Database Migration (`Supabase`)**:
   - Open Supabase Dashboard -> **SQL Editor** -> run [`backend/src/db/episode-sync-migration.sql`](../backend/src/db/episode-sync-migration.sql).
   - This idempotently creates `public.anime_sync_schedules`, `public.catalog_episodes`, `public.episode_notifications`, and `public.user_anime_alerts` with unique constraints, due-job indexes, and RLS policies.
2. **Configure Backend Environment Variables (`Render`)**:
   - Set **`SUPABASE_SERVICE_ROLE_KEY`** (required for backend worker writes into PostgreSQL sync tables).
   - Optional overrides:
     - `ANIVAULT_API_URL` (defaults to `https://anivaultapi-production.up.railway.app`)
     - `EPISODE_SYNC_ENABLED` (`true` by default; `false` disables scheduler)
     - `EPISODE_SYNC_DATA_FILE` (local atomic fallback file path; defaults to `.data/episode-sync-state.json`)
3. **Frontend Vercel Caching**:
   - [`frontend/vercel.json`](../frontend/vercel.json) now applies `Cache-Control: public, max-age=31536000, immutable` on `/assets/(.*)` and `no-cache, no-store, must-revalidate` on `/index.html`.
4. **Build Order**:
   - `npm run build:shared` -> `npm run build:backend` & `npm run build:frontend` (already wired in root `package.json`).

---

## H. Honest Production Readiness Assessment

- **Ready for Production Deployment**:
  - Frontend bundle splitting, route CSS extraction, `HomePage` critical-path decoupling, backend bounded LRU + Redis cooldown/POST, TMDB socket pooling & image sizing, response gzip compression, and all new sync API routes compile cleanly with zero lint/type errors and verified E2E execution.
  - Even before applying the Supabase SQL migration or `SUPABASE_SERVICE_ROLE_KEY`, the backend starts cleanly and persists sync schedules/catalog/notifications into its atomic local JSON store (`backend/.data/episode-sync-state.json`).
- **Caveats to Complete Before / During Rollout**:
  - On Render's ephemeral local filesystem, durable survival across container redeploys for the episode sync queue requires running `backend/src/db/episode-sync-migration.sql` and adding `SUPABASE_SERVICE_ROLE_KEY` in Render environment variables so `EpisodeSyncStore` operates in `supabase` PostgreSQL mode rather than `file` fallback mode.
  - Because Render runs an in-process worker loop (`setInterval`), external cron or an external uptime ping against `/health` prevents Render free-tier sleep from pausing scheduled sync ticks between active viewer sessions.
