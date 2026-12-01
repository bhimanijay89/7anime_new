import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPlaybackSpeed,
  formatPlayerTime,
  getBufferedRangesPercent,
  getSavedResumeSeconds,
  PLAYER_SHORTCUTS,
  PLAYER_SPEEDS,
} from './playerUtils.ts';

test('formatPlayerTime formats sub-minute, minute, and hour timestamps accurately', () => {
  assert.equal(formatPlayerTime(-5), '0:00');
  assert.equal(formatPlayerTime(0), '0:00');
  assert.equal(formatPlayerTime(65), '1:05');
  assert.equal(formatPlayerTime(3661), '1:01:01');
});

test('clampPlaybackSpeed selects supported speeds cleanly', () => {
  assert.deepEqual([...PLAYER_SPEEDS], [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
  assert.equal(clampPlaybackSpeed(undefined), 1);
  assert.equal(clampPlaybackSpeed(1.5), 1.5);
  assert.equal(clampPlaybackSpeed(5), 2);
  assert.equal(clampPlaybackSpeed(0.1), 0.5);
});

test('getBufferedRangesPercent computes buffered segment spans relative to duration', () => {
  const mockRanges = {
    length: 2,
    start: (i: number) => (i === 0 ? 0 : 120),
    end: (i: number) => (i === 0 ? 60 : 300),
  } as unknown as TimeRanges;

  const pct = getBufferedRangesPercent(mockRanges, 600);
  assert.deepEqual(pct, [
    { startPct: 0, widthPct: 10 },
    { startPct: 20, widthPct: 30 },
  ]);
  assert.deepEqual(getBufferedRangesPercent(mockRanges, 0), []);
});

test('getSavedResumeSeconds restores mid-episode progress while skipping completed or tiny seeks', () => {
  const history = [
    { routeId: 'show-1', episode: 3, positionSec: 342.8, durationSec: 1440, audioMode: 'sub' as const, updatedAt: 100 },
    { routeId: 'show-1', episode: 4, positionSec: 1350, durationSec: 1440, audioMode: 'sub' as const, updatedAt: 200 },
    { routeId: 'show-1', episode: 5, positionSec: 3, durationSec: 1440, audioMode: 'sub' as const, updatedAt: 300 },
  ];

  assert.equal(getSavedResumeSeconds(history, 'show-1', 3, 90), 342);
  assert.equal(getSavedResumeSeconds(history, 'show-1', 4, 90), 0); // >90% finished
  assert.equal(getSavedResumeSeconds(history, 'show-1', 5, 90), 0); // <=5s ignored
  assert.equal(getSavedResumeSeconds(history, 'show-1', 99, 90), 0);
  assert.ok(PLAYER_SHORTCUTS.length >= 10);
});
