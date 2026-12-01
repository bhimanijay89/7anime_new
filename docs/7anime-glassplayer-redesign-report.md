# 7Anime — Strictly In-Video GlassPlayer Redesign & Collapsible Navbar Report

## 1. Architecture Overview

The **7Anime GlassPlayer** places **100% of player controls, timeline scrubbing, menus, and settings strictly inside the `.glassplayer` video container** (`PlayerOverlayControls.tsx` + `PlayerSettingsPanel.tsx`) using layered top and bottom cinematic scrims, floating frosted-plum menus, and zero controls rendered beneath the video.

A companion **Angular Collapsible Navigation Bar** (`nav-collapse-tab`) lets viewers manually hide and restore the main `.sitebar` header on Watch routes to expand vertical viewing space.

---

## 2. Files Changed, Created, and Removed

### Removed
- `frontend/src/components/player/PlayerControlsDeck.tsx` — Removed below-video deck so no playback controls exist outside the video viewport.

### Created
- `frontend/src/components/player/PlayerOverlayControls.tsx` — In-video overlay chrome inside `.glassplayer` containing:
  - **Top Scrim (`.gp-overlay__top`)**: Episode context metadata (`series · Episode N` + title).
  - **Center Controls (`.gp-overlay__center`)**: `-10s` seek back, central Play/Pause button, `+10s` seek forward.
  - **Floating In-Video Menus (`.gp-invideo-menu` / `.gp-invideo-settings`)**: `Quality`, `Speed`, `Audio`, `Subtitles`, and unified 6-category `Player Settings` positioned strictly inside `.glassplayer` bounds (scrolling internally on compact viewports without portaling outside the video).
  - **Bottom Control Bar (`.gp-overlay__bottom`)**: `PlayerProgressBar` stacked above Play/Pause, Previous/Next Episode, Volume/Mute + slider, Time display, compact `Speed`, `Quality`, `Audio`, `CC`, `Autoplay`, `Skip`, `Theater`, `Ambient`, `Settings`, and `Fullscreen`.
- `frontend/src/components/player/PlayerProgressBar.tsx` — Buffered ranges, played bar, optional chapter markers, hover/drag timestamp tooltip, release-commit seeking, and keyboard slider (`ArrowLeft`/`ArrowRight`/`Home`/`End`).
- `frontend/src/components/player/PlayerErrorState.tsx` — In-stage Loading, Ended (Replay + Next episode), and user-friendly Error states with manual `Retry` and server switcher actions.
- `frontend/src/components/player/playerUtils.ts` & `frontend/src/components/player/playerUtils.test.ts` — Pure helpers and unit tests for time formatting, playback speeds (`0.5x`–`2x`), buffered percentage calculation, watch-resume threshold logic, and keyboard shortcut metadata.

### Modified
- `frontend/src/components/GlassPlayer.tsx` — Hosts `<EmbedFrame>`, `<PlayerErrorState>`, and `<PlayerOverlayControls>` strictly inside `.glassplayer`; implements `CONTROLS_IDLE_MS = 3000` inactivity auto-hide (staying visible while paused, focused inside controls, or while any menu/panel is open), pointer/tap toggle, keyboard shortcuts, saved resume position, and `Escape` menu dismissal (`stopPropagation()` so menus close before restoring a collapsed navbar).
- `frontend/src/components/player/PlayerSettingsPanel.tsx` — Refactored into strictly in-video `.gp-invideo-settings` (no mobile bottom-sheet portal outside the player), with 6 categories (`Playback`, `Quality`, `Audio`, `Subtitles`, `Display & Ambient`, `Shortcuts`), `All` overview grid, quick category tabs, and `Escape` close.
- `frontend/src/components/EmbedFrame.tsx` — Removed native `<video controls>` attribute and wired `onAudioStateChange`.
- `frontend/src/services/player/hls/types.ts` & `frontend/src/services/player/hls/hlsPlaybackController.ts` — Added `AudioTrackState`, `SubtitleTrackOption`, `AUDIO_TRACKS_UPDATED` / `AUDIO_TRACK_SWITCHED` notifications, `getAudioState()`, and `selectAudioTrack()`.
- `frontend/src/types/settings.ts` — Added persisted optional `playbackSpeed`, `volume`, and `muted` fields on `PlayerPreferences`.
- `frontend/src/pages/WatchPage.tsx` — Removed redundant `.watch-toolbar` and `WatchSettingsSheet` while preserving server/SUB/DUB controls, `WatchAnimeMeta`, playlist sidebar, and comments below the player.
- `frontend/src/components/SiteHeader.tsx` & `frontend/src/App.tsx` — Added session-scoped `watchNavCollapsed` state on Watch routes, `forceHidden` prop on `SiteHeader`, `data-watch-nav-collapsed` attribute on `.app`, angular `.nav-collapse-tab` toggle (`Hide navigation` / `Show navigation`), `fullscreenchange` hiding, `Escape` restoration when no player menu/modal is open, and automatic reset when navigating away from Watch routes.
- `frontend/src/styles/glassplayer.css` & `frontend/src/styles/layout.css` — Added `.gp-overlay*` / `.gp-invideo-*` responsive styling (bounded `390px` mobile drawer), `.watch-shell` clearance and collapse transitions, and layered `clip-path: polygon(...)` chamfered trapezoid `.nav-collapse-tab` styles.
- `frontend/src/services/player/hls/hlsAdaptive.test.ts` — Updated AniVault single-failure assertion and added multi-track HLS audio switching test.

---

## 3. HLS, Ambient & Core Preservation

- `hls.js@1.6.15` (`hlsLoader.ts`, `AdaptiveNetworkController`, `BufferMonitor`, `ErrorRecoveryManager`, `QualityController`, `PlaybackTelemetryCollector`) and `anivaultApi.ts` user-initiated stream resolution remain intact with zero background HLS polling or automatic retries.
- `window.__hlsConstructCount` stayed unchanged across quality switches, speed changes, audio switching, subtitle toggling, Theater Mode, Ambient Mode, and navbar collapse/expand in Chromium E2E tests.
- Ambilight (`useLiveAmbient` + `AmbientSettingsControls`), ASS/VTT styled subtitles (`SubtitleSettingsControls`), watch history resume, Autoplay Next, Auto-skip, Fullscreen, and Discord Rich Presence remain integrated inside `GlassPlayer.tsx`.

---

## 4. Verification Results

| Check | Result | Details |
| --- | --- | --- |
| `npm --workspace=frontend run lint` (`oxlint`) | **PASS** | `0` errors, `101` pre-existing warnings across 131 files |
| `npm --workspace=frontend run build` (`tsc -b && vite build`) | **PASS** | Clean TypeScript compile and Vite production bundle |
| `tsx --test` frontend suite (8 files) | **PASS** | **41/41 tests passed** (`0` failed, `0` skipped) including `playerUtils.test.ts` (4/4), `hlsAdaptive.test.ts` (10/10), `anivaultApi.test.ts` (4/4), `liveAmbient.test.ts` (3/3), `catalogFilter.test.ts` (8/8), `scheduleService.test.ts` (6/6), `translations.test.ts` (3/3), `homeSchedule.test.ts` (3/3) |
| Headless Chromium E2E (`verify_glassplayer_redesign.mjs`) | **PASS** | Verified strictly in-video controls, zero below-video deck, `3s` inactivity auto-hide during playback, open menus/settings bounded inside `.glassplayer` on `1280×860` and `390×844`, `720p` quality + `1.5x` speed + `EN` audio + subtitles without recreating `Hls`, collapsible angular navbar (`Hide navigation` / `Show navigation`) on desktop & mobile (`844×390`, `390×844`), `Escape` hierarchy (closes player menu first, then restores navbar), `0` horizontal overflow, and `0` page errors |
| Visual Screenshot Inspection | **PASS** | Inspected desktop expanded, desktop collapsed + in-video Settings, and `390×844` mobile screenshots; confirmed `.nav-collapse-tab` sits cleanly above `.glassplayer` without overlapping the video or top scrim |
| Live third-party AniVault stream & OS fullscreen API | **NOT RUN** | E2E uses mocked `window.Hls` / AniVault manifest; OS fullscreen transition is restricted under headless Chromium |
