import test from 'node:test';
import assert from 'node:assert/strict';
import type { AiringScheduleItem } from '@7anime/shared';
import {
  assignEpisodesToCalendar,
  computeWeeklyCalendar,
  detectUserTimeZone,
  formatLocalTime,
  formatScheduleCountdown,
} from './scheduleTimezone.ts';

function makeEpisode(airingAt: number, title = 'Midnight Cross Show'): AiringScheduleItem {
  return {
    id: airingAt,
    anilistId: 1001,
    routeId: 'midnight-cross-show-1001',
    title,
    episode: 5,
    airingAt,
    timeUntilAiring: 3600,
    status: 'upcoming',
    genres: ['Action'],
  };
}

test('detectUserTimeZone resolves a valid runtime IANA timezone string', () => {
  const tz = detectUserTimeZone();
  assert.equal(typeof tz, 'string');
  assert.ok(tz.length > 0);
  // Ensure Intl accepts it without throwing
  assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', { timeZone: tz }));
});

test('computeWeeklyCalendar builds 7 Monday-Sunday days in any IANA timezone', () => {
  const ref = new Date('2026-11-26T12:00:00Z'); // Thursday
  for (const tz of ['Asia/Kolkata', 'Europe/Berlin', 'Asia/Tokyo', 'America/New_York']) {
    const cal = computeWeeklyCalendar(0, ref, tz, 'en-US');
    assert.equal(cal.timeZone, tz);
    assert.equal(cal.days.length, 7);
    assert.equal(cal.days[0].dayName, 'Monday');
    assert.equal(cal.days[6].dayName, 'Sunday');
    assert.equal(cal.days.filter((d) => d.isToday).length, 1);
  }
});

test('assignEpisodesToCalendar handles midnight rollovers dynamically across timezones', () => {
  // 2026-11-26 23:30:00 UTC (Thursday night UTC)
  // In America/New_York (UTC-5): 2026-11-26 18:30 (Thursday 2026-11-26)
  // In Europe/Berlin (UTC+1):   2026-11-27 00:30 (Friday 2026-11-27)
  // In Asia/Kolkata (UTC+5:30): 2026-11-27 05:00 (Friday 2026-11-27)
  // In Asia/Tokyo (UTC+9):      2026-11-27 08:30 (Friday 2026-11-27)
  const utcMidnightCross = Math.floor(new Date('2026-11-26T23:30:00Z').getTime() / 1000);
  const ref = new Date('2026-11-26T12:00:00Z');
  const ep = makeEpisode(utcMidnightCross);

  const nyCal = assignEpisodesToCalendar(computeWeeklyCalendar(0, ref, 'America/New_York'), [ep]);
  assert.equal(nyCal.days.find((d) => d.dateStr === '2026-11-26')?.episodes.length, 1);
  assert.equal(nyCal.days.find((d) => d.dateStr === '2026-11-27')?.episodes.length, 0);

  const berlinCal = assignEpisodesToCalendar(computeWeeklyCalendar(0, ref, 'Europe/Berlin'), [ep]);
  assert.equal(berlinCal.days.find((d) => d.dateStr === '2026-11-26')?.episodes.length, 0);
  assert.equal(berlinCal.days.find((d) => d.dateStr === '2026-11-27')?.episodes.length, 1);

  const istCal = assignEpisodesToCalendar(computeWeeklyCalendar(0, ref, 'Asia/Kolkata'), [ep]);
  assert.equal(istCal.days.find((d) => d.dateStr === '2026-11-27')?.episodes.length, 1);

  const tokyoCal = assignEpisodesToCalendar(computeWeeklyCalendar(0, ref, 'Asia/Tokyo'), [ep]);
  assert.equal(tokyoCal.days.find((d) => d.dateStr === '2026-11-27')?.episodes.length, 1);
});

test('computeWeeklyCalendar handles DST spring-forward and fall-back day durations accurately', () => {
  // America/New_York spring forward: Sunday 2026-03-08 (23-hour day = 82800s)
  const nySpringCal = computeWeeklyCalendar(0, new Date('2026-03-06T12:00:00Z'), 'America/New_York');
  const springSunday = nySpringCal.days.find((d) => d.dateStr === '2026-03-08');
  assert.ok(springSunday);
  assert.equal(springSunday.endSec - springSunday.startSec + 1, 23 * 3600);

  // Europe/Berlin fall back: Sunday 2026-10-25 (25-hour day = 90000s)
  const berlinFallCal = computeWeeklyCalendar(0, new Date('2026-10-23T12:00:00Z'), 'Europe/Berlin');
  const fallSunday = berlinFallCal.days.find((d) => d.dateStr === '2026-10-25');
  assert.ok(fallSunday);
  assert.equal(fallSunday.endSec - fallSunday.startSec + 1, 25 * 3600);
});

test('formatLocalTime converts UTC timestamps dynamically across regions', () => {
  const utcSec = Math.floor(new Date('2026-07-15T12:00:00Z').getTime() / 1000);
  const ist = formatLocalTime(utcSec, 'Asia/Kolkata', 'en-US');
  const berlinSummer = formatLocalTime(utcSec, 'Europe/Berlin', 'en-US');
  const tokyo = formatLocalTime(utcSec, 'Asia/Tokyo', 'en-US');
  const nySummer = formatLocalTime(utcSec, 'America/New_York', 'en-US');

  assert.ok(ist.includes('5:30 PM'), `Expected 5:30 PM IST, got: ${ist}`);
  assert.ok(berlinSummer.includes('2:00 PM'), `Expected 2:00 PM CEST, got: ${berlinSummer}`);
  assert.ok(tokyo.includes('9:00 PM'), `Expected 9:00 PM JST, got: ${tokyo}`);
  assert.ok(nySummer.includes('8:00 AM'), `Expected 8:00 AM EDT, got: ${nySummer}`);
});

test('formatScheduleCountdown remains timezone-independent relative to airingAt and nowSec', () => {
  const target = 1_750_005_000;
  assert.deepEqual(formatScheduleCountdown(target, target - 90), {
    label: 'in 1m 30s',
    isAired: false,
  });
  assert.deepEqual(formatScheduleCountdown(target, target + 10), {
    label: 'Aired',
    isAired: true,
  });
});
