import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { User } from '@supabase/supabase-js';
import { authRouter } from '../routes/auth.route.js';
import {
  supabaseService,
  SupabaseQueryError,
  type LibraryFolderRecord,
  type WatchHistoryItem,
  type WatchlistItem,
} from '../services/supabase/supabase.service.js';

test('Library & watchlist HTTP APIs reject unauthenticated callers, enforce JWT ownership, move statuses without duplicates, and support delete/history/folders', async () => {
  const watchlistDb = new Map<string, WatchlistItem>(); // key = `${userId}:${animeId}`
  const historyDb = new Map<string, WatchHistoryItem>(); // key = `${userId}:${animeId}:${ep}`
  const folderDb = new Map<string, LibraryFolderRecord>(); // key = `${userId}:${folderId}`

  const origVerify = supabaseService.verifyUserToken.bind(supabaseService);
  const origGetWl = supabaseService.getWatchlist.bind(supabaseService);
  const origUpsertWl = supabaseService.upsertWatchlistItem.bind(supabaseService);
  const origDelWl = supabaseService.deleteWatchlistItem.bind(supabaseService);
  const origBulkWl = supabaseService.bulkUpsertWatchlistItems.bind(supabaseService);
  const origGetLikes = supabaseService.getUserLikedAnimeIds.bind(supabaseService);
  const origGetHist = supabaseService.getWatchHistory.bind(supabaseService);
  const origUpsertHist = supabaseService.upsertWatchHistoryItem.bind(supabaseService);
  const origClearHist = supabaseService.clearWatchHistory.bind(supabaseService);
  const origGetFolders = supabaseService.getLibraryFolders.bind(supabaseService);
  const origUpsertFolder = supabaseService.upsertLibraryFolder.bind(supabaseService);
  const origDelFolder = supabaseService.deleteLibraryFolder.bind(supabaseService);

  supabaseService.verifyUserToken = async (token: string) => {
    if (token === 'valid-alice-jwt') {
      return {
        id: '11111111-1111-4111-8111-111111111111',
        email: 'alice@7anime.example',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        app_metadata: { provider: 'email' },
      } as User;
    }
    if (token === 'valid-bob-jwt') {
      return {
        id: '22222222-2222-4222-8222-222222222222',
        email: 'bob@7anime.example',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        app_metadata: { provider: 'email' },
      } as User;
    }
    return null;
  };

  supabaseService.getWatchlist = async (userId) =>
    Array.from(watchlistDb.values()).filter((item) => item.userId === userId);
  supabaseService.upsertWatchlistItem = async (item) => {
    watchlistDb.set(`${item.userId}:${item.animeId}`, { ...item, updatedAt: new Date().toISOString() });
    return { success: true };
  };
  supabaseService.deleteWatchlistItem = async (userId, animeId) => {
    watchlistDb.delete(`${userId}:${animeId}`);
    return { success: true };
  };
  supabaseService.bulkUpsertWatchlistItems = async (userId, items) => {
    for (const item of items) {
      watchlistDb.set(`${userId}:${item.animeId}`, { ...item, userId, updatedAt: new Date().toISOString() });
    }
    return { success: true, importedCount: items.length };
  };
  supabaseService.getUserLikedAnimeIds = async () => [154587];
  supabaseService.getWatchHistory = async (userId) =>
    Array.from(historyDb.values()).filter((item) => item.userId === userId);
  supabaseService.upsertWatchHistoryItem = async (item) => {
    historyDb.set(`${item.userId}:${item.animeId}:${item.episodeNumber}`, {
      ...item,
      updatedAt: new Date().toISOString(),
    });
    return { success: true };
  };
  supabaseService.clearWatchHistory = async (userId) => {
    for (const k of Array.from(historyDb.keys())) {
      if (k.startsWith(`${userId}:`)) historyDb.delete(k);
    }
    return { success: true };
  };
  supabaseService.getLibraryFolders = async (userId) => ({
    folders: Array.from(folderDb.values()).filter((f) => f.userId === userId),
  });
  supabaseService.upsertLibraryFolder = async (folder) => {
    folderDb.set(`${folder.userId}:${folder.folderId}`, { ...folder, updatedAt: new Date().toISOString() });
    return { success: true };
  };
  supabaseService.deleteLibraryFolder = async (userId, folderId) => {
    folderDb.delete(`${userId}:${folderId}`);
    return { success: true };
  };

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}/api/auth`;

  try {
    // 1. Direct logged-out requests to every personal library/save endpoint are rejected (HTTP 401)
    const protectedEndpoints: Array<[string, string, unknown?]> = [
      ['GET', `${baseUrl}/watchlist`],
      ['POST', `${baseUrl}/watchlist`, { animeId: 154587, animeTitle: 'Frieren', status: 'watching' }],
      ['POST', `${baseUrl}/watchlist/import`, { items: [{ animeId: 154587, animeTitle: 'Frieren', status: 'watching' }] }],
      ['DELETE', `${baseUrl}/watchlist/154587`],
      ['GET', `${baseUrl}/likes`],
      ['GET', `${baseUrl}/history`],
      ['POST', `${baseUrl}/history`, { animeId: 154587, animeTitle: 'Frieren', episodeNumber: 1, progressSeconds: 120, durationSeconds: 1440 }],
      ['DELETE', `${baseUrl}/history`],
      ['GET', `${baseUrl}/folders`],
      ['POST', `${baseUrl}/folders`, { folderId: 'favorites', name: 'All-Time Favorites', itemIds: [] }],
      ['PUT', `${baseUrl}/folders/favorites`, { name: 'All-Time Favorites', itemIds: ['154587'] }],
      ['DELETE', `${baseUrl}/folders/custom-1`],
    ];

    for (const [method, url, body] of protectedEndpoints) {
      const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.equal(res.status, 401, `${method} ${url} must reject anonymous caller`);
    }

    const authHeaders = {
      Authorization: 'Bearer valid-alice-jwt',
      'Content-Type': 'application/json',
    };

    // 2. Add anime to Watching (and verify status normalization for plan -> plan_to_watch)
    const addWatching = await fetch(`${baseUrl}/watchlist`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ animeId: 154587, animeTitle: 'Frieren', status: 'watching' }),
    });
    assert.equal(addWatching.status, 200);

    // 3. Move Watching -> Completed: updates same DB record without creating a duplicate row
    const moveCompleted = await fetch(`${baseUrl}/watchlist`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ animeId: 154587, animeTitle: 'Frieren', status: 'completed' }),
    });
    assert.equal(moveCompleted.status, 200);

    // 4. Add second anime to On Hold
    const addOnHold = await fetch(`${baseUrl}/watchlist`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ animeId: 21, animeTitle: 'One Piece', status: 'on_hold' }),
    });
    assert.equal(addOnHold.status, 200);

    const listRes = await fetch(`${baseUrl}/watchlist`, { headers: { Authorization: 'Bearer valid-alice-jwt' } });
    assert.equal(listRes.status, 200);
    assert.match(listRes.headers.get('cache-control') || '', /no-store/i);
    const listJson = (await listRes.json()) as { data: WatchlistItem[] };
    assert.equal(listJson.data.length, 2, 'Watchlist must stay deduplicated per (user_id, anime_id)');
    assert.equal(listJson.data.find((x) => x.animeId === 154587)?.status, 'completed');
    assert.equal(listJson.data.find((x) => x.animeId === 21)?.status, 'on_hold');

    // 4b. Cross-user isolation: Bob has zero access to Alice's watchlist and independent counts/records
    const bobListEmpty = (await (
      await fetch(`${baseUrl}/watchlist`, { headers: { Authorization: 'Bearer valid-bob-jwt' } })
    ).json()) as { data: WatchlistItem[] };
    assert.equal(bobListEmpty.data.length, 0);

    await fetch(`${baseUrl}/watchlist`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-bob-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ animeId: 171018, animeTitle: 'DAN DA DAN', status: 'plan' }),
    });
    await fetch(`${baseUrl}/watchlist`, {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-bob-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ animeId: 151807, animeTitle: 'Solo Leveling', status: 'dropped' }),
    });

    const bobAfter = (await (
      await fetch(`${baseUrl}/watchlist`, { headers: { Authorization: 'Bearer valid-bob-jwt' } })
    ).json()) as { data: WatchlistItem[] };
    assert.equal(bobAfter.data.length, 2);
    assert.equal(bobAfter.data.find((x) => x.animeId === 171018)?.status, 'plan_to_watch');
    assert.equal(bobAfter.data.find((x) => x.animeId === 151807)?.status, 'dropped');

    // Alice still sees only her own 2 entries after Bob writes
    const aliceReloadRes = (await (
      await fetch(`${baseUrl}/watchlist`, { headers: { Authorization: 'Bearer valid-alice-jwt' } })
    ).json()) as { data: WatchlistItem[] };
    assert.equal(aliceReloadRes.data.length, 2);
    assert.equal(aliceReloadRes.data.some((x) => x.animeId === 171018), false);

    // 5. Delete removes cleanly without affecting another user
    const delRes = await fetch(`${baseUrl}/watchlist/21`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer valid-alice-jwt' },
    });
    assert.equal(delRes.status, 200);
    const afterDel = (await (await fetch(`${baseUrl}/watchlist`, { headers: { Authorization: 'Bearer valid-alice-jwt' } })).json()) as {
      data: WatchlistItem[];
    };
    assert.equal(afterDel.data.length, 1);

    // 6. Database / RLS failure must NEVER silently return HTTP 200 empty array
    supabaseService.getWatchlist = async () => {
      throw new SupabaseQueryError('Permission denied reading personal library data.', 403, 'WATCHLIST_PERMISSION_DENIED');
    };
    const errRes = await fetch(`${baseUrl}/watchlist`, { headers: { Authorization: 'Bearer valid-alice-jwt' } });
    assert.equal(errRes.status, 403);
    const errBody = (await errRes.json()) as { success: boolean; errorCode?: string; error?: string };
    assert.equal(errBody.success, false);
    assert.equal(errBody.errorCode, 'WATCHLIST_PERMISSION_DENIED');

    // Missing accessToken on real SupabaseService.getWatchlist throws SupabaseQueryError(401), never returns []
    await assert.rejects(
      () => origGetWl('11111111-1111-4111-8111-111111111111', ''),
      (err: unknown) => err instanceof SupabaseQueryError && err.statusCode === 401
    );

    // 6. History & folders sync cleanly for authenticated user
    const histRes = await fetch(`${baseUrl}/history`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        animeId: 154587,
        animeTitle: 'Frieren',
        episodeNumber: 5,
        progressSeconds: 420,
        durationSeconds: 1440,
      }),
    });
    assert.equal(histRes.status, 200);

    const folderRes = await fetch(`${baseUrl}/folders/my-favs`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Top Picks', itemIds: ['frieren-154587'] }),
    });
    assert.equal(folderRes.status, 200);
  } finally {
    supabaseService.verifyUserToken = origVerify;
    supabaseService.getWatchlist = origGetWl;
    supabaseService.upsertWatchlistItem = origUpsertWl;
    supabaseService.deleteWatchlistItem = origDelWl;
    supabaseService.bulkUpsertWatchlistItems = origBulkWl;
    supabaseService.getUserLikedAnimeIds = origGetLikes;
    supabaseService.getWatchHistory = origGetHist;
    supabaseService.upsertWatchHistoryItem = origUpsertHist;
    supabaseService.clearWatchHistory = origClearHist;
    supabaseService.getLibraryFolders = origGetFolders;
    supabaseService.upsertLibraryFolder = origUpsertFolder;
    supabaseService.deleteLibraryFolder = origDelFolder;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('library-watchlist-rls-migration.sql enforces strict auth.uid() WITH CHECK policies and revokes anon writes', async () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const sql = await fs.readFile(path.resolve(__dirname, '../db/library-watchlist-rls-migration.sql'), 'utf8');

  assert.match(sql, /REVOKE ALL ON TABLE public\.watchlist FROM anon;/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.watch_history FROM anon;/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.library_folders FROM anon;/);
  assert.match(sql, /CREATE POLICY "Users can update their own watchlist entries\.[\s\S]*WITH CHECK \(\(SELECT auth\.uid\(\)\) = user_id\);/);
  assert.match(sql, /CREATE POLICY "Users can update their own watch progress\.[\s\S]*WITH CHECK \(\(SELECT auth\.uid\(\)\) = user_id\);/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.library_folders/);
});
