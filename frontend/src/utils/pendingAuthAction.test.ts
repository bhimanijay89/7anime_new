import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clearPendingAuthAction,
  consumePendingAuthAction,
  peekPendingAuthAction,
  savePendingAuthAction,
} from './pendingAuthAction.ts';
import {
  createFolder,
  INITIAL_LIBRARY_STATE,
  parseImportedLibraryBackup,
  recordWatchProgress,
  removeFromLibrary,
  setWatchStatus,
  toggleFolderItem,
} from './libraryStore.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('PendingAuthAction persists across redirects, executes at most once, clears on cancel, and expires cleanly', () => {
  const prevStorage = (globalThis as { sessionStorage?: Storage }).sessionStorage;
  (globalThis as { sessionStorage: Storage }).sessionStorage = createMemoryStorage();

  try {
    // 1. Save pending Add-to-List action -> consume runs once, second consume returns null
    savePendingAuthAction({ type: 'set_status', routeId: 'frieren-154587', status: 'watching' });
    assert.deepEqual(peekPendingAuthAction(), {
      type: 'set_status',
      routeId: 'frieren-154587',
      status: 'watching',
    });
    const firstConsume = consumePendingAuthAction();
    assert.deepEqual(firstConsume, {
      type: 'set_status',
      routeId: 'frieren-154587',
      status: 'watching',
    });
    assert.equal(consumePendingAuthAction(), null, 'Pending action must never replay twice');

    // 2. Closing modal without login clears pending action so nothing saves later
    savePendingAuthAction({ type: 'toggle_like', animeId: 154587, routeId: 'frieren-154587' });
    clearPendingAuthAction();
    assert.equal(consumePendingAuthAction(), null);

    // 3. Stale pending action past TTL expires safely
    savePendingAuthAction({ type: 'create_folder', name: 'Favorites 2026', initialRouteId: 'one-piece-21' });
    const expired = consumePendingAuthAction(Date.now() + 11 * 60 * 1000);
    assert.equal(expired, null);
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { sessionStorage?: Storage }).sessionStorage;
    } else {
      (globalThis as { sessionStorage: Storage }).sessionStorage = prevStorage;
    }
  }
});

test('Separate status catalogs move items cleanly without duplicates and Recently Watched stays derived from real watch activity only', () => {
  let state = INITIAL_LIBRARY_STATE;

  // 1. Add Anime A to Watching -> only in Watching; Recent Watched remains empty!
  state = setWatchStatus(state, 'anime-a', 'watching', 1000);
  assert.equal(Object.values(state.entries).filter((e) => e.status === 'watching').length, 1);
  assert.equal(state.history.length, 0, 'Status change alone must not populate Recently Watched');

  // 2. Move Anime A from Watching -> Completed -> removed from Watching, present in Completed
  state = setWatchStatus(state, 'anime-a', 'completed', 2000);
  assert.equal(Object.values(state.entries).filter((e) => e.status === 'watching').length, 0);
  assert.equal(Object.values(state.entries).filter((e) => e.status === 'completed').length, 1);
  assert.equal(Object.keys(state.entries).length, 1);

  // 3. Add Anime B to On Hold -> appears only in On Hold
  state = setWatchStatus(state, 'anime-b', 'on_hold', 3000);
  assert.equal(Object.values(state.entries).filter((e) => e.status === 'on_hold').length, 1);
  assert.equal(Object.values(state.entries).filter((e) => e.status === 'completed').length, 1);

  // 4. Actual watch activity updates Recently Watched deduplicated per anime and ordered newest first
  state = recordWatchProgress(state, { routeId: 'anime-a', episode: 1, positionSec: 120, durationSec: 1440, audioMode: 'sub' }, 4000);
  state = recordWatchProgress(state, { routeId: 'anime-b', episode: 3, positionSec: 300, durationSec: 1440, audioMode: 'dub' }, 5000);
  state = recordWatchProgress(state, { routeId: 'anime-a', episode: 2, positionSec: 90, durationSec: 1440, audioMode: 'sub' }, 6000);
  assert.equal(state.history.length, 2);
  assert.equal(state.history[0].routeId, 'anime-a');
  assert.equal(state.history[0].episode, 2);
  assert.equal(state.history[1].routeId, 'anime-b');

  // 5. Folders & backup import remain functional
  state = createFolder(state, 'Winter Picks', 'anime-a', 7000);
  const folder = state.folders.find((f) => f.name === 'Winter Picks');
  assert.ok(folder);
  assert.deepEqual(folder.itemIds, ['anime-a']);
  state = toggleFolderItem(state, folder.id, 'anime-b');
  assert.deepEqual(state.folders.find((f) => f.id === folder.id)?.itemIds, ['anime-a', 'anime-b']);

  const parsed = parseImportedLibraryBackup(JSON.stringify({ entries: [{ routeId: 'anime-c', status: 'plan', progress: 0, updatedAt: 8000 }] }));
  assert.equal(parsed?.entries?.['anime-c']?.status, 'plan');

  state = removeFromLibrary(state, 'anime-a');
  assert.equal(state.entries['anime-a'], undefined);
  assert.deepEqual(state.folders.find((f) => f.id === folder.id)?.itemIds, ['anime-b']);
});

test('LibraryPage exposes separate Watching, Plan to Watch, Completed, On Hold, Dropped, and Recently Watched views without mixing statuses', async () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const libSrc = await fs.readFile(path.resolve(__dirname, '../pages/LibraryPage.tsx'), 'utf8');
  assert.match(libSrc, /status: 'watching'/);
  assert.match(libSrc, /status: 'plan'/);
  assert.match(libSrc, /status: 'completed'/);
  assert.match(libSrc, /status: 'on_hold'/);
  assert.match(libSrc, /status: 'dropped'/);
  assert.match(libSrc, /case 'recent':/);
  assert.match(libSrc, /library-mobile-strip/);
  assert.match(libSrc, /library-nav-aside/);
});
