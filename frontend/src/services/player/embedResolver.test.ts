import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolvePlayerEmbed,
  parseEmbedProgressMessage,
  normalizePlayerServer,
  ANIMETVPLUS_STRICT_SANDBOX,
  NXSHA_STANDARD_SANDBOX,
} from './index.ts';
import {
  clearAniVaultStreamCache,
  FRIENDLY_STREAM_UNAVAILABLE_MESSAGE,
  resolveAniVaultStream,
} from './anivaultApi.ts';

test('AnimeTVPlus Server 1 resolves AniList embed URL with strict sandbox and no auto-next/auto-skip', () => {
  const res = resolvePlayerEmbed({
    server: 'server1',
    anilistId: 151807,
    malId: 52299,
    tmdbId: 127532,
    episodeNumber: 3,
  });

  assert.equal(res.ok, true);
  assert.equal(res.provider, 'animetvplus');
  assert.equal(
    res.embedUrl,
    'https://embed.animetvplus.site/home/embed/anilist/151807/3'
  );
  assert.equal(res.sandboxMode, 'strict');
  assert.equal(res.sandboxAttribute, ANIMETVPLUS_STRICT_SANDBOX);
  assert.equal(res.sandboxAttribute?.includes('allow-same-origin'), false);
  assert.equal(res.sandboxAttribute?.includes('allow-popups'), false);
  assert.equal(res.sandboxAttribute?.includes('allow-top-navigation'), false);
  assert.equal(res.capabilities.autoNext, false);
  assert.equal(res.capabilities.autoSkip, false);
  assert.equal(res.capabilities.theaterMode, true);
  assert.equal(res.capabilities.ambientMode, true);
  assert.equal(res.capabilities.fullscreen, true);
});

test('AnimeTVPlus never substitutes MAL ID into AniList endpoint when AniList ID is missing', () => {
  const res = resolvePlayerEmbed({
    server: 'server1',
    anilistId: null,
    malId: 52299,
    episodeNumber: 1,
  });

  assert.equal(res.ok, false);
  assert.equal(res.embedUrl, null);
  assert.equal(res.errorCode, 'missing_anilist_id');
});

test('NXsha Hindi resolves dynamic TMDB TV URL with season, episode, ?lang=hi, and standard popup-blocking sandbox', () => {
  const s1e1 = resolvePlayerEmbed({
    server: 'hindi',
    anilistId: 151807,
    tmdbId: 105009,
    mediaType: 'tv',
    seasonNumber: 1,
    episodeNumber: 1,
  });
  assert.equal(s1e1.ok, true);
  assert.equal(s1e1.embedUrl, 'https://nxsha.space/embed/tv/105009/1/1?lang=hi');
  assert.equal(s1e1.sandboxMode, 'standard');
  assert.equal(s1e1.sandboxAttribute, NXSHA_STANDARD_SANDBOX);
  assert.equal(s1e1.sandboxAttribute?.includes('allow-popups'), false);
  assert.equal(s1e1.sandboxAttribute?.includes('allow-popups-to-escape-sandbox'), false);
  assert.equal(s1e1.sandboxAttribute?.includes('allow-top-navigation'), false);
  assert.equal(s1e1.capabilities.autoplay, true);
  assert.equal(s1e1.capabilities.autoNext, false);
  assert.equal(s1e1.capabilities.autoSkip, false);

  // Season 2 Episode 8 (with tmdbEpisodeNumber override for continuous TMDB seasons)
  const s2e8 = resolvePlayerEmbed({
    server: 'hindi',
    anilistId: 145064,
    tmdbId: 95479,
    mediaType: 'tv',
    seasonNumber: 2,
    episodeNumber: 1,
    tmdbEpisodeNumber: 8,
  });
  assert.equal(s2e8.ok, true);
  assert.equal(s2e8.embedUrl, 'https://nxsha.space/embed/tv/95479/2/8?lang=hi');
});

test('NXsha Hindi validates TMDB ID and rejects movies or missing TMDB mappings', () => {
  const missingTmdb = resolvePlayerEmbed({
    server: 'hindi',
    anilistId: 163329,
    malId: 54918,
    tmdbId: null,
    mediaType: 'tv',
    seasonNumber: 1,
    episodeNumber: 1,
  });
  assert.equal(missingTmdb.ok, false);
  assert.equal(missingTmdb.embedUrl, null);
  assert.equal(missingTmdb.errorCode, 'missing_tmdb_id');

  const movieTmdb = resolvePlayerEmbed({
    server: 'hindi',
    anilistId: 21519,
    tmdbId: 372058,
    mediaType: 'movie',
    seasonNumber: 1,
    episodeNumber: 1,
  });
  assert.equal(movieTmdb.ok, false);
  assert.equal(movieTmdb.embedUrl, null);
  assert.equal(movieTmdb.errorCode, 'unsupported_media_type');
});

test('MegaPlay preserves AniList (beta) and MAL (default) variants with sub/dub and legacy non-sandboxed mode', () => {
  const betaSub = resolvePlayerEmbed({
    server: 'beta',
    anilistId: 21,
    malId: 21,
    episodeNumber: 10,
    audioMode: 'sub',
  });
  assert.equal(betaSub.ok, true);
  assert.equal(betaSub.provider, 'megaplay');
  assert.equal(betaSub.embedUrl, 'https://megaplay.buzz/stream/ani/21/10/sub');
  assert.equal(betaSub.sandboxMode, 'none');
  assert.equal(betaSub.sandboxAttribute, undefined);
  assert.equal(betaSub.capabilities.autoNext, true);
  assert.equal(betaSub.capabilities.autoSkip, true);

  const backupDub = resolvePlayerEmbed({
    server: 'default',
    anilistId: 151807,
    malId: 52299,
    episodeNumber: 4,
    audioMode: 'dub',
  });
  assert.equal(backupDub.ok, true);
  assert.equal(backupDub.embedUrl, 'https://megaplay.buzz/stream/mal/52299/4/dub');
  assert.equal(backupDub.sandboxAttribute, undefined);
});

test('normalizePlayerServer and parseEmbedProgressMessage behave cleanly', () => {
  assert.equal(normalizePlayerServer('hindi'), 'hindi');
  assert.equal(normalizePlayerServer('beta'), 'beta');
  assert.equal(normalizePlayerServer('default'), 'default');
  assert.equal(normalizePlayerServer('unknown'), 'server1');

  const parsed = parseEmbedProgressMessage({
    data: JSON.stringify({ currentTime: 125.4, duration: 1420, ended: false }),
  } as MessageEvent);
  assert.deepEqual(parsed, {
    progressSeconds: 125.4,
    durationSeconds: 1420,
    completed: false,
    isPaused: false,
  });
});

test('resolveAniVaultStream calls AniVault once on user Play and succeeds cleanly', async () => {
  clearAniVaultStreamCache();
  let fetchCalls = 0;

  const mockFetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({
        hlsProxyUrl: 'https://proxy.example/stream/master.m3u8',
        m3u8: 'https://cdn.example/master.m3u8',
        serverName: 'ZokoAnime',
        subtitles: [{ lang: 'en', label: 'English', url: 'https://cdn.example/en.vtt', default: true }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const res = await resolveAniVaultStream({
    server: 'server1',
    anilistId: 151807,
    malId: 52299,
    episodeNumber: 1,
    audioMode: 'sub',
    fetchImpl: mockFetch,
  });

  assert.equal(fetchCalls, 1);
  assert.equal(res.ok, true);
  assert.equal(res.hlsProxyUrl, 'https://proxy.example/stream/master.m3u8');
  assert.equal(res.subtitles.length, 1);
});

test('resolveAniVaultStream makes zero automatic retries on failure and shows friendly message', async () => {
  clearAniVaultStreamCache();
  let fetchCalls = 0;

  const failingFetch = (async () => {
    fetchCalls += 1;
    return new Response(
      JSON.stringify({ error: 'Upstream 502 Bad Gateway stack trace internal' }),
      { status: 502, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const res = await resolveAniVaultStream({
    server: 'server1',
    anilistId: 99999,
    episodeNumber: 2,
    audioMode: 'sub',
    fetchImpl: failingFetch,
  });

  assert.equal(fetchCalls, 1, 'Must never perform hidden automatic retry loops');
  assert.equal(res.ok, false);
  assert.equal(res.errorMessage, FRIENDLY_STREAM_UNAVAILABLE_MESSAGE);
  assert.equal(res.errorMessage?.includes('502'), false);
  assert.equal(res.errorMessage?.includes('Upstream'), false);

  // Explicit user retry (`bypassCache: true`) issues a fresh request and recovers
  let recoverCalls = 0;
  const recoveringFetch = (async () => {
    recoverCalls += 1;
    return new Response(
      JSON.stringify({ hlsProxyUrl: 'https://proxy.example/stream/ep2.m3u8' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const retried = await resolveAniVaultStream({
    server: 'server1',
    anilistId: 99999,
    episodeNumber: 2,
    audioMode: 'sub',
    bypassCache: true,
    fetchImpl: recoveringFetch,
  });

  assert.equal(recoverCalls, 1);
  assert.equal(retried.ok, true);
  assert.equal(retried.hlsProxyUrl, 'https://proxy.example/stream/ep2.m3u8');
});

test('resolveAniVaultStream deduplicates concurrent user play clicks and rejects empty responses', async () => {
  clearAniVaultStreamCache();
  let concurrentCalls = 0;

  const slowFetch = (async () => {
    concurrentCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return new Response(JSON.stringify({ hlsProxyUrl: '' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const [r1, r2] = await Promise.all([
    resolveAniVaultStream({
      server: 'default',
      anilistId: 77777,
      episodeNumber: 3,
      audioMode: 'dub',
      fetchImpl: slowFetch,
    }),
    resolveAniVaultStream({
      server: 'default',
      anilistId: 77777,
      episodeNumber: 3,
      audioMode: 'dub',
      fetchImpl: slowFetch,
    }),
  ]);

  assert.equal(concurrentCalls, 1, 'Concurrent duplicate clicks share one in-flight call');
  assert.equal(r1.ok, false);
  assert.equal(r2.ok, false);
  assert.equal(r1.errorMessage, FRIENDLY_STREAM_UNAVAILABLE_MESSAGE);
});
