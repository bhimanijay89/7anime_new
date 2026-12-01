import test from 'node:test';
import assert from 'node:assert/strict';
import {
  invalidateAniVaultStream,
  FRIENDLY_STREAM_UNAVAILABLE_MESSAGE,
  resolveAniVaultStream,
} from './anivaultApi.ts';

test('resolveAniVaultStream calls AniVault once on user Play and succeeds cleanly', async () => {
  invalidateAniVaultStream({ server: 'server1', anilistId: 151807, malId: 52299, episodeNumber: 1, audioMode: 'sub' });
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
  invalidateAniVaultStream({ server: 'server1', anilistId: 99999, episodeNumber: 2, audioMode: 'sub' });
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
  invalidateAniVaultStream({ server: 'default', anilistId: 77777, episodeNumber: 3, audioMode: 'dub' });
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

test('resolveAniVaultStream handles network/timeout exceptions cleanly with friendly message', async () => {
  invalidateAniVaultStream({ server: 'server1', anilistId: 88888, episodeNumber: 4, audioMode: 'sub' });
  let calls = 0;
  const networkFail = (async () => {
    calls += 1;
    throw new Error('ECONNREFUSED https://internal.provider.local/secret');
  }) as unknown as typeof fetch;

  const res = await resolveAniVaultStream({
    server: 'server1',
    anilistId: 88888,
    episodeNumber: 4,
    audioMode: 'sub',
    fetchImpl: networkFail,
  });

  assert.equal(calls, 1);
  assert.equal(res.ok, false);
  assert.equal(res.errorMessage, FRIENDLY_STREAM_UNAVAILABLE_MESSAGE);
  assert.equal(res.errorMessage?.includes('ECONNREFUSED'), false);
  assert.equal(res.errorMessage?.includes('internal.provider'), false);
});
