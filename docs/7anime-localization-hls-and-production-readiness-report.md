# 7Anime — Localization, HLS Architecture & Production Readiness Report

## 1. Executive Summary

This report documents the implementation and verification of schedule-only episode synchronization (with background HLS probing removed), user-initiated AniVault HLS error/retry handling, automatic browser timezone and language localization, dub availability metadata investigation, and Supabase/Render production readiness checks for **7Anime**.

All TypeScript and Vite production builds, linter checks (`oxlint` — 0 errors), frontend unit test suites (24/24 tests passing), backend episode-sync & cache suites (13/13 tests passing), and headless Chromium E2E browser checks passed without runtime exceptions.

---

## 2. Background HLS Availability Verification Removal

### What Was Removed
- **Deleted** `backend/src/services/sync/hls-availability-verifier.ts` (`HlsAvailabilityVerifier`, `IHlsAvailabilityVerifier`, and exponential-backoff probing against AniVault).
- Removed `anivaultApiUrl` (`ANIVAULT_API_URL`) from `backend/src/config/env.ts` since the backend no longer probes streaming providers.
- Simplified `SyncJobStatus` in `backend/src/services/sync/episode-sync.types.ts` and `shared/types/anime.ts` (`EpisodeSyncStatusSummary.counts`) from `'scheduled' | 'due_pending_hls' | 'verified_available' | 'permanently_unavailable'` to `'scheduled' | 'synced'`, removing retry-delay polling fields (`retryCount`, `nextRetryAt`, `HlsVerificationResult`, `playbackAvailable`, `playbackServer`, `verifiedAt`).
- Updated `backend/src/services/sync/episode-sync.store.ts` and `backend/src/db/episode-sync-migration.sql` so queue claims only select `status = 'scheduled'` jobs where `airing_at <= now`.
- Removed `"SYNCED · STREAM PROCESSING"` badges and synthetic `playbackAvailable: false` flags from `backend/src/controllers/anime.controller.ts` (`getRecentAiring`), `backend/src/services/metadata/resolver/episode-resolver.service.ts`, and `frontend/src/pages/LatestPage.tsx`.

### Current Schedule-Driven Flow
`EpisodeSyncService` (`backend/src/services/sync/episode-sync.service.ts`) now operates purely on airing schedules:
1. `syncAiringSchedules()` ingests AniList `airingSchedules` (UTC `airingAt` unix seconds) across eligible releases.
2. When `airingAt <= now`, `runDueSyncCycle()` atomically claims due jobs via lease (`lockedUntil` / `lockedBy`).
3. `processClaimedJob()` immediately inserts the episode into `catalog_episodes` (`Episode N` fallback title and banner/poster thumbnail), marks the schedule row `'synced'`, emits at most one idempotent row in `episode_notifications`, and invalidates Redis episode and recent-airing caches — making **zero outbound HTTP requests to AniVault**.

---

## 3. User-Initiated HLS Playback & Error Handling

- **Single User-Triggered Request (`frontend/src/services/player/anivaultApi.ts`)**:
  - Removed the hidden automatic retry loop (`for (let attempt = 0; attempt < 2; ...)` + `TRANSIENT_RETRY_DELAY_MS`).
  - Preserved `inFlightResolutions` deduplication so concurrent duplicate play clicks on the same `(server, anilistId, malId, episodeNumber, audioMode)` share one fetch call.
  - Sanitized all HTTP non-OK, timeout, network, empty `hlsProxyUrl`, and invalid URL errors into one friendly message (`FRIENDLY_STREAM_UNAVAILABLE_MESSAGE`):
    > `"This episode isn't available right now. Please try again in a little while."`
- **Explicit Retry Only (`frontend/src/components/GlassPlayer.tsx`)**:
  - Updated `handleStreamExpired` to remove automatic silent `onRetryResolve()` calls on stream expiry; instead displays the friendly error overlay with manual **Retry** (`onRetryResolve` -> `bypassCache: true`) and server-switch buttons.

---

## 4. Automatic Browser Timezone Localization

- Created pure Intl timezone utilities in `frontend/src/utils/scheduleTimezone.ts` (re-exported by `frontend/src/services/scheduleService.ts`) and removed all hardcoded `IST_OFFSET_MS = 5.5 * 3600 * 1000`, `Asia/Kolkata`, and `formatIstTime` logic:
  - `detectUserTimeZone()` reads `Intl.DateTimeFormat().resolvedOptions().timeZone`, validates with `Intl.DateTimeFormat`, and falls back safely to `'UTC'`.
  - `zonedMidnightToUtcSec()` performs two-pass `Intl.DateTimeFormat(..., { hourCycle: 'h23' }).formatToParts` refinement so calendar boundaries handle DST spring-forward (23h days) and fall-back (25h days) transitions as well as half-hour offsets.
  - `computeWeeklyCalendar()`, `assignEpisodesToCalendar()`, and `formatLocalTime()` format weekly Monday–Sunday ranges, episode day buckets (across midnight crossings), and episode cards in the active timezone.
- Updated `frontend/src/pages/SchedulePage.tsx` and `frontend/src/utils/homeSchedule.ts` (`formatUpcomingCountdown`) to format dates/times in the user's detected timezone (or manual override).
- Updated `backend/src/controllers/anime.controller.ts` (`getWeeklySchedule`) response `timezone` field from `'Asia/Kolkata'` to `'UTC'`.
- Added optional manual timezone override (`'auto'` default or common IANA zones stored under `'7anime:timezone:v1'`) in `frontend/src/context/AppContext.tsx` and `frontend/src/pages/SettingsPage.tsx`.

---

## 5. Automatic Browser Language Localization

- Improved `frontend/src/i18n/locales.ts`:
  - `getNavigatorLanguages()` falls back to `navigator.language` when `navigator.languages` is empty.
  - `detectBrowserLocale()` matches exact BCP 47 tags case-insensitively (`de-de` -> `de-DE`) and resolves generic `'en'` to `'en-US'` cleanly before prefix matching other locales (`'xx-ZZ'` falls back to `'en-US'`).
  - Added `getDetectedBrowserLanguageName()` so `SettingsPage.tsx` displays the real detected browser language instead of the previous static `"Browser language: English"` string.
- Fixed persistence behavior in `frontend/src/context/AppContext.tsx`:
  - Previously, a `useEffect` wrote `localStorage.setItem('7anime:locale:v1', locale)` immediately on initial load, locking auto-detected values permanently.
  - Now, automatic browser detection stays dynamic until the user explicitly chooses a language (`setLocale`), and choosing `"Auto"` (`resetLocaleToAuto`) clears the manual override key.
  - Preserved lazy non-English dictionary loading (`ensureLocaleLoaded` in `frontend/src/i18n/translations.ts`) and anime metadata/title display rules.

---

## 6. Dub Availability Investigation

Inspected backend metadata providers and resolvers:
- `backend/src/services/metadata/providers/anilist.provider.ts` (`L539-L540`): statically sets `hasSub: true, hasDub: false`.
- `backend/src/services/metadata/providers/kitsu.provider.ts` (`L196-L197`): statically sets `hasSub: true, hasDub: false`.
- `backend/src/services/metadata/resolver/episode-resolver.service.ts` (`L231-L232`, `L506-L507`): sets `hasSub: true, hasDub: false` for TMDB and schedule-synced catalog episodes (never fabricating dub availability).
- **Conclusion**: None of the currently integrated metadata providers (AniList, TMDB, Kitsu) expose per-episode English dub availability metadata cleanly. `hasDub` remains conservatively `false` rather than guessed or fabricated.

---

## 7. Production Readiness & Persistence Review

Reviewed `backend/src/db/episode-sync-migration.sql`, `backend/src/services/sync/episode-sync.store.ts`, `backend/src/services/sync/episode-sync.service.ts`, `backend/src/server.ts`, `backend/src/services/supabase/supabase.service.ts`, and `render.yaml`:
- **PostgreSQL Schema (`episode-sync-migration.sql`)**:
  - Tables: `anime_sync_schedules` (`uq_sync_schedule (anilist_id, season_number, episode_number)` + `idx_sync_due (status, airing_at)`), `catalog_episodes` (`uq_catalog_episode` + indexes on `(anilist_id, episode_number)` and `(airing_at DESC)`), `episode_notifications` (`uq_episode_notification`), `user_anime_alerts` (`uq_user_anime_alert`).
  - RLS enabled across all 4 tables; public `SELECT` on `catalog_episodes` and `episode_notifications`; `auth.uid() = user_id` scoping on `user_anime_alerts`. `anime_sync_schedules` has RLS enabled with no public policy, accessible exclusively to the backend `service_role` client.
  - Note for existing Supabase projects where the prior migration was already run: either re-create `anime_sync_schedules` and `catalog_episodes` with the simplified schema or drop `CHECK` constraints/obsolete columns (`retry_count`, `next_retry_at`, `playback_available`, `playback_server`, `verified_at`) if keeping strict column parity.
- **Render Hosting (`render.yaml`) & File Fallback Caveat**:
  - `render.yaml` deploys the Express backend on `plan: starter` with `healthCheckPath: /health` and shutdown cleanup (`episodeSyncService.stopScheduler()`).
  - Without `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`, `EpisodeSyncStore` falls back to `.data/episode-sync-state.json` on Render's local disk, which is **ephemeral** across redeploys or container restarts. Configuring Supabase service-role credentials and applying `episode-sync-migration.sql` is **required** for durable production persistence across restarts.
  - Note on multi-worker & idle behavior: Render Web Services only spin down on free tiers (`plan: starter` stays awake); however, `claimDueJobs` uses lease locking (`locked_until`, `locked_by`) so multiple instances do not double-claim the same schedule row.

---

## 8. Files Changed

### Deleted
- `backend/src/services/sync/hls-availability-verifier.ts`

### Added
- `frontend/src/utils/scheduleTimezone.ts`
- `frontend/src/services/player/anivaultApi.test.ts`
- `docs/7anime-localization-hls-and-production-readiness-report.md`

### Modified
- `shared/types/anime.ts`
- `backend/src/config/env.ts`
- `backend/src/db/episode-sync-migration.sql`
- `backend/src/services/sync/episode-sync.types.ts`
- `backend/src/services/sync/episode-sync.store.ts`
- `backend/src/services/sync/episode-sync.service.ts`
- `backend/src/controllers/anime.controller.ts`
- `backend/src/services/metadata/resolver/episode-resolver.service.ts`
- `backend/src/tests/episode-sync.test.ts`
- `frontend/src/services/player/anivaultApi.ts`
- `frontend/src/components/GlassPlayer.tsx`
- `frontend/src/services/scheduleService.ts`
- `frontend/src/utils/homeSchedule.ts`
- `frontend/src/utils/scheduleService.test.ts`
- `frontend/src/pages/SchedulePage.tsx`
- `frontend/src/pages/HomePage.tsx`
- `frontend/src/pages/LatestPage.tsx`
- `frontend/src/pages/SettingsPage.tsx`
- `frontend/src/i18n/locales.ts`
- `frontend/src/i18n/translations.test.ts`
- `frontend/src/context/AppContext.tsx`

---

## 9. Verification Results

| Check | Scope | Result |
| --- | --- | --- |
| `@7anime/shared` build (`tsc`) | Shared types package | **Passed** |
| `backend` build (`tsc`) | Express server, resolvers & sync worker | **Passed** |
| `frontend` lint (`oxlint`) | 124 files, 116 rules | **Passed** (0 errors, 90 pre-existing warnings) |
| `frontend` build (`tsc -b && vite build`) | Production client bundle | **Passed** (built in 37.73s) |
| Backend core unit tests (`episode-sync.test.js`, `cache-system.test.js`) | Sync scheduling, zero AniVault background calls, concurrency lock, file recovery, mocked Supabase mode, HTTP/LRU/Redis cache | **13/13 Passed** |
| Backend metadata suites (`artwork-identity.test.js`, `guaranteed-catalogue.test.js`) | Logo identity & guaranteed episode catalog checks | **Passed** (34/34 assertions; pre-existing live-API `episode-resolver.test.js` Scenario 1 failed 1/10 because Black Clover S2 hardcoded count `7` is now `8` aired episodes) |
| Frontend unit tests (`tsx --test`) | `anivaultApi.test.ts`, `scheduleService.test.ts`, `homeSchedule.test.ts`, `catalogFilter.test.ts`, `translations.test.ts` | **24/24 Passed** |
| Headless Chrome CDP E2E (`verify_final_regression.mjs`) | Fresh `de-DE` auto-detect, Settings language display & `ja-JP` reload persistence, `Europe/Berlin` Schedule (zero `Asia/Kolkata`), 0 background AniVault calls across Settings/Schedule/Detail, single user Play call on 502 error + friendly message + explicit Retry (`2` total calls), 0 page errors | **Passed** |

---

## 10. Production Deployment Checklist

1. Execute `backend/src/db/episode-sync-migration.sql` in the target Supabase PostgreSQL project (ensuring simplified `'scheduled' | 'synced'` check constraints and `catalog_episodes` columns match).
2. Confirm `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are set in the Render service environment variables (without exposing service-role keys to the frontend).
3. Verify `EPISODE_SYNC_ENABLED` is unset or `'true'` in Render so the background schedule worker runs automatically at boot.
4. Keep `render.yaml` `plan: starter` (or above) with `healthCheckPath: /health` and Upstash Redis credentials configured for persistent multi-tier API caching.
