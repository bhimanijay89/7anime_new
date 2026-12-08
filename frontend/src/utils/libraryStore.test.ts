import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFallbackAnimeTitle,
  computeWatchTimeMinutes,
  createFolder,
  extractNumericAnimeId,
  findLibraryEntry,
  INITIAL_LIBRARY_STATE,
  parseImportedLibraryBackup,
  recordWatchProgress,
  removeFromLibrary,
  resolveLibraryStatusView,
  setWatchStatus,
  toggleFolderItem,
  toggleTitleLike,
} from './libraryStore.ts';

test('setWatchStatus, folders, and removeFromLibrary maintain clean relational state', () => {
  let state = INITIAL_LIBRARY_STATE;
  state = setWatchStatus(state, 'one-piece-1642-oxbpvt', 'watching', 1000);
  assert.equal(state.entries['one-piece-1642-oxbpvt']?.status, 'watching');

  state = createFolder(state, 'Weekend Binges', 'one-piece-1642-oxbpvt', 2000);
  assert.equal(state.folders.length, 2);
  const newFolder = state.folders[1];
  assert.deepEqual(newFolder.itemIds, ['one-piece-1642-oxbpvt']);

  // Toggle out of folder
  state = toggleFolderItem(state, newFolder.id, 'one-piece-1642-oxbpvt');
  assert.deepEqual(state.folders[1].itemIds, []);

  // Re-add then remove whole title from library
  state = toggleFolderItem(state, newFolder.id, 'one-piece-1642-oxbpvt');
  state = removeFromLibrary(state, 'one-piece-1642-oxbpvt');
  assert.equal(state.entries['one-piece-1642-oxbpvt'], undefined);
  assert.deepEqual(state.folders[1].itemIds, []);
});

test('recordWatchProgress updates history and computes watch minutes', () => {
  let state = setWatchStatus(INITIAL_LIBRARY_STATE, 'one-piece-1642-oxbpvt', 'watching');
  state = recordWatchProgress(
    state,
    {
      routeId: 'one-piece-1642-oxbpvt',
      episode: 5,
      positionSec: 600,
      durationSec: 1440,
      audioMode: 'sub',
    },
    3000
  );

  assert.equal(state.history.length, 1);
  assert.equal(state.entries['one-piece-1642-oxbpvt']?.progress, 5);
  assert.equal(computeWatchTimeMinutes(state), 120);
});

test('toggleTitleLike and parseImportedLibraryBackup handle valid & invalid payloads', () => {
  const liked = toggleTitleLike(INITIAL_LIBRARY_STATE, 'one-piece-1642-oxbpvt');
  assert.deepEqual(liked.likedIds, ['one-piece-1642-oxbpvt']);

  const parsed = parseImportedLibraryBackup(
    JSON.stringify({
      entries: {
        'one-piece-1642-oxbpvt': {
          routeId: 'one-piece-1642-oxbpvt',
          status: 'completed',
          progress: 1122,
          updatedAt: 1000,
        },
      },
    })
  );
  assert.equal(parsed?.entries?.['one-piece-1642-oxbpvt']?.status, 'completed');
  assert.equal(parseImportedLibraryBackup('not json'), null);
});

test('extractNumericAnimeId handles live AniList slugs, suffixed catalog slugs, and excludes season/part numbers', () => {
  assert.equal(extractNumericAnimeId(154587), 154587);
  assert.equal(extractNumericAnimeId('154587'), 154587);
  assert.equal(extractNumericAnimeId('frieren-beyond-journey-s-end-154587'), 154587);
  assert.equal(extractNumericAnimeId('kaiju-no-8-153288'), 153288);
  assert.equal(extractNumericAnimeId('mob-psycho-100-21507'), 21507);
  assert.equal(extractNumericAnimeId('cyberpunk-edgerunners-2-195539-goisul'), 195539);
  assert.equal(extractNumericAnimeId('blue-box-season-2'), null);
  assert.equal(extractNumericAnimeId('attack-on-titan-part-2'), null);
  assert.equal(extractNumericAnimeId(''), null);
});

test('resolveLibraryStatusView keeps sidebar counts strictly synced with rendered entries across all 5 categories, even when static catalog lacks them', () => {
  let state = INITIAL_LIBRARY_STATE;

  // Simulate 6 Completed AniList entries missing from static catalog JSON (Bug 1 root cause)
  const completedIds = [
    { routeId: 'solo-leveling-151807', animeId: 151807, animeTitle: 'Solo Leveling', posterUrl: 'https://s4.anilist.co/file/solo.jpg', format: 'TV' },
    { routeId: 'dandadan-171018', animeId: 171018, animeTitle: 'DAN DA DAN', posterUrl: 'https://s4.anilist.co/file/ddd.jpg', format: 'TV' },
    { routeId: '176496', animeId: 176496, animeTitle: 'Solo Leveling Season 2' }, // Missing posterUrl/format still renders via fallback
    { routeId: 'frieren-beyond-journey-s-end-154587', animeId: 154587, animeTitle: 'Frieren', format: 'TV' },
    { routeId: 'kaiju-no-8-153288', animeId: 153288 }, // Missing title falls back cleanly to humanized slug
    { routeId: 'blue-box-170942', animeId: 170942, animeTitle: 'Blue Box' },
  ];

  for (let i = 0; i < completedIds.length; i++) {
    const item = completedIds[i];
    state = setWatchStatus(state, item.routeId, 'completed', 5000 + i, item);
  }
  state = setWatchStatus(state, 'one-piece-21', 'watching', 6000, { animeId: 21, animeTitle: 'One Piece' });
  state = setWatchStatus(state, 'chainsaw-man-127230', 'plan', 7000, { animeId: 127230, animeTitle: 'Chainsaw Man' });
  state = setWatchStatus(state, 'vinland-saga-101348', 'on_hold', 8000, { animeId: 101348, animeTitle: 'Vinland Saga' });

  // Corrupt blank entry with no ID/title should be excluded from BOTH count and rendered list
  state = {
    ...state,
    entries: {
      ...state.entries,
      '': { routeId: '', status: 'completed', progress: 0, updatedAt: 100 },
    },
  };

  // Static catalog lookup always misses live entries here
  const view = resolveLibraryStatusView(state.entries, () => undefined);

  assert.equal(view.statusCounts.completed, 6);
  assert.equal(view.itemsByStatus.completed.length, 6);
  assert.equal(view.statusCounts.watching, 1);
  assert.equal(view.itemsByStatus.watching.length, 1);
  assert.equal(view.statusCounts.plan, 1);
  assert.equal(view.itemsByStatus.plan.length, 1);
  assert.equal(view.statusCounts.on_hold, 1);
  assert.equal(view.itemsByStatus.on_hold.length, 1);
  assert.equal(view.statusCounts.dropped, 0);
  assert.equal(view.itemsByStatus.dropped.length, 0);
  assert.equal(view.totalCount, 9);

  // Verify fallback metadata safely constructs valid AnimeTitle cards
  const missingTitleFallback = view.itemsByStatus.completed.find((x) => x.anime.id === 153288);
  assert.ok(missingTitleFallback);
  assert.equal(missingTitleFallback.anime.title, 'Kaiju No 8');
  assert.ok(missingTitleFallback.anime.poster.startsWith('/assets/posters/'));

  // Key consistency: updating/looking up via full slug or numeric ID targets the exact same entry without duplicating
  const foundBySlug = findLibraryEntry(state.entries, 'solo-leveling-season-2-176496', 176496);
  assert.equal(foundBySlug?.routeId, '176496');

  state = setWatchStatus(state, 'solo-leveling-season-2-176496', 'watching', 9000, {
    animeId: 176496,
    animeTitle: 'Solo Leveling Season 2',
  });
  const afterMove = resolveLibraryStatusView(state.entries, () => undefined);
  assert.equal(afterMove.statusCounts.completed, 5);
  assert.equal(afterMove.statusCounts.watching, 2);
  assert.equal(afterMove.totalCount, 9);
  assert.equal(buildFallbackAnimeTitle({ routeId: '' }), null);
});
