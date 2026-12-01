import type { AiringScheduleItem } from '@7anime/shared';

export interface ScheduleDay {
  dayName: string; // 'Monday', 'Tuesday', ...
  shortName: string; // 'Mon', 'Tue', ...
  dateStr: string; // 'YYYY-MM-DD'
  displayDate: string; // 'Nov 23'
  isToday: boolean;
  startSec: number; // UTC unix seconds for 00:00:00 in active timeZone
  endSec: number; // UTC unix seconds for 23:59:59 in active timeZone
  episodes: AiringScheduleItem[];
}

export interface WeeklyScheduleData {
  weekLabel: string; // 'Nov 23 – Nov 29, 2026'
  timeZone: string; // Effective IANA timezone
  startSec: number; // Monday 00:00:00 in UTC seconds
  endSec: number; // Sunday 23:59:59 in UTC seconds
  days: ScheduleDay[];
  totalEpisodes: number;
}

export interface TimeZoneOption {
  id: string;
  label: string;
}

export const COMMON_TIMEZONES: readonly TimeZoneOption[] = [
  { id: 'America/New_York', label: 'Eastern Time (America/New_York)' },
  { id: 'America/Chicago', label: 'Central Time (America/Chicago)' },
  { id: 'America/Denver', label: 'Mountain Time (America/Denver)' },
  { id: 'America/Los_Angeles', label: 'Pacific Time (America/Los_Angeles)' },
  { id: 'America/Sao_Paulo', label: 'Brasilia (America/Sao_Paulo)' },
  { id: 'Europe/London', label: 'London (Europe/London)' },
  { id: 'Europe/Berlin', label: 'Central Europe (Europe/Berlin)' },
  { id: 'Europe/Paris', label: 'Paris (Europe/Paris)' },
  { id: 'Asia/Dubai', label: 'Dubai (Asia/Dubai)' },
  { id: 'Asia/Kolkata', label: 'India (Asia/Kolkata)' },
  { id: 'Asia/Bangkok', label: 'Indochina (Asia/Bangkok)' },
  { id: 'Asia/Singapore', label: 'Singapore (Asia/Singapore)' },
  { id: 'Asia/Tokyo', label: 'Japan (Asia/Tokyo)' },
  { id: 'Asia/Seoul', label: 'Korea (Asia/Seoul)' },
  { id: 'Australia/Sydney', label: 'Sydney (Australia/Sydney)' },
  { id: 'UTC', label: 'Coordinated Universal Time (UTC)' },
];

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz || typeof tz !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Automatically detects the user's browser IANA timezone via Intl API.
 * Falls back safely to 'UTC' if runtime detection is unavailable.
 */
export function detectUserTimeZone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidTimeZone(resolved)) {
      return resolved;
    }
  } catch {
    // ignore Intl errors in restricted environments
  }
  return 'UTC';
}

export interface ZonedDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number;
  second: number;
  dateStr: string; // 'YYYY-MM-DD'
}

export function getZonedDateParts(epochMs: number, timeZone: string): ZonedDateParts {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = fmt.formatToParts(new Date(epochMs));
  const lookup: Record<string, number> = {};
  for (const part of parts) {
    if (
      part.type === 'year' ||
      part.type === 'month' ||
      part.type === 'day' ||
      part.type === 'hour' ||
      part.type === 'minute' ||
      part.type === 'second'
    ) {
      lookup[part.type] = Number.parseInt(part.value, 10);
    }
  }

  const year = lookup.year ?? 1970;
  const month = lookup.month ?? 1;
  const day = lookup.day ?? 1;
  const rawHour = lookup.hour ?? 0;
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = lookup.minute ?? 0;
  const second = lookup.second ?? 0;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateStr: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/**
 * Converts a calendar midnight (YYYY-MM-DD 00:00:00) in `timeZone` to exact UTC epoch seconds.
 * Performs a two-pass offset refinement so DST spring-forward and fall-back transitions resolve accurately.
 */
export function zonedMidnightToUtcSec(year: number, month: number, day: number, timeZone: string): number {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const targetUtcAsIfLocalMs = Date.UTC(year, month - 1, day, 0, 0, 0);

  const p1 = getZonedDateParts(targetUtcAsIfLocalMs, safeTz);
  const pass1OffsetMs =
    Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute, p1.second) - targetUtcAsIfLocalMs;
  const firstGuessMs = targetUtcAsIfLocalMs - pass1OffsetMs;

  const p2 = getZonedDateParts(firstGuessMs, safeTz);
  const pass2OffsetMs =
    Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, p2.second) - firstGuessMs;
  return Math.floor((targetUtcAsIfLocalMs - pass2OffsetMs) / 1000);
}

/**
 * Returns a readable display string for an IANA timezone (e.g. "Europe/Berlin (CEST)").
 */
export function getTimeZoneDisplayLabel(
  timeZone: string,
  locale = 'en-US',
  referenceDate: Date = new Date()
): string {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  try {
    const parts = new Intl.DateTimeFormat(locale, {
      timeZone: safeTz,
      timeZoneName: 'short',
    }).formatToParts(referenceDate);
    const shortName = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (shortName && shortName !== safeTz) {
      return `${safeTz} (${shortName})`;
    }
  } catch {
    // ignore formatting fallback
  }
  return safeTz;
}

/**
 * Given a reference date and an integer week offset (0 = current week, -1 = last week, +1 = next week),
 * computes the 7 schedule days (Monday to Sunday) in the specified (or browser-detected) IANA timezone.
 */
export function computeWeeklyCalendar(
  weekOffset = 0,
  referenceNow: Date = new Date(),
  timeZone: string = detectUserTimeZone(),
  locale = 'en-US'
): WeeklyScheduleData {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : detectUserTimeZone();
  const todayParts = getZonedDateParts(referenceNow.getTime(), safeTz);
  const todayDayOfWeek = new Date(
    Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day)
  ).getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat

  const distFromMon = todayDayOfWeek === 0 ? 6 : todayDayOfWeek - 1;
  const mondayCalendarUtc = new Date(
    Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day - distFromMon + weekOffset * 7)
  );

  let weekdayFormatter: Intl.DateTimeFormat | null = null;
  let shortWeekdayFormatter: Intl.DateTimeFormat | null = null;
  let monthDayFormatter: Intl.DateTimeFormat | null = null;
  try {
    weekdayFormatter = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' });
    shortWeekdayFormatter = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'short' });
    monthDayFormatter = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'short', day: 'numeric' });
  } catch {
    // Fallback to English arrays below
  }

  const days: ScheduleDay[] = [];
  for (let i = 0; i < 7; i++) {
    const dayDate = new Date(mondayCalendarUtc.getTime() + i * 86400 * 1000);
    const y = dayDate.getUTCFullYear();
    const m = dayDate.getUTCMonth() + 1;
    const d = dayDate.getUTCDate();
    const nextDayDate = new Date(dayDate.getTime() + 86400 * 1000);

    const startSec = zonedMidnightToUtcSec(y, m, d, safeTz);
    const nextStartSec = zonedMidnightToUtcSec(
      nextDayDate.getUTCFullYear(),
      nextDayDate.getUTCMonth() + 1,
      nextDayDate.getUTCDate(),
      safeTz
    );
    const endSec = nextStartSec - 1;

    const dow = dayDate.getUTCDay();
    const dateStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const displayDate = monthDayFormatter
      ? monthDayFormatter.format(dayDate)
      : `${MONTH_NAMES[m - 1]} ${d}`;

    days.push({
      dayName: weekdayFormatter ? weekdayFormatter.format(dayDate) : DAY_NAMES[dow],
      shortName: shortWeekdayFormatter ? shortWeekdayFormatter.format(dayDate) : DAY_SHORT_NAMES[dow],
      dateStr,
      displayDate,
      isToday: dateStr === todayParts.dateStr,
      startSec,
      endSec,
      episodes: [],
    });
  }

  const firstDay = days[0];
  const lastDay = days[6];
  const startYear = mondayCalendarUtc.getUTCFullYear();
  const weekLabel = `${firstDay.displayDate} – ${lastDay.displayDate}, ${startYear}`;

  return {
    weekLabel,
    timeZone: safeTz,
    startSec: firstDay.startSec,
    endSec: lastDay.endSec,
    days,
    totalEpisodes: 0,
  };
}

/**
 * Assigns schedule items to their exact local calendar day in `timeZone` (handling midnight crossings & DST).
 */
export function assignEpisodesToCalendar(
  calendar: WeeklyScheduleData,
  episodes: AiringScheduleItem[],
  timeZone: string = calendar.timeZone || detectUserTimeZone()
): WeeklyScheduleData {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : calendar.timeZone || 'UTC';
  const days = calendar.days.map((day) => ({
    ...day,
    episodes: [] as AiringScheduleItem[],
  }));

  const dayMap = new Map<string, AiringScheduleItem[]>();
  days.forEach((d) => dayMap.set(d.dateStr, d.episodes));

  episodes.forEach((ep) => {
    const epDateStr = getZonedDateParts(ep.airingAt * 1000, safeTz).dateStr;
    const list = dayMap.get(epDateStr);
    if (list) {
      list.push(ep);
    }
  });

  days.forEach((day) => {
    day.episodes.sort((a, b) => a.airingAt - b.airingAt);
  });

  return {
    ...calendar,
    timeZone: safeTz,
    days,
    totalEpisodes: episodes.length,
  };
}

/**
 * Formats a UTC unix seconds timestamp into a readable localized time string in `timeZone`.
 */
export function formatLocalTime(
  unixSec: number,
  timeZone: string = detectUserTimeZone(),
  locale = 'en-US'
): string {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  try {
    return new Intl.DateTimeFormat(locale, {
      timeZone: safeTz,
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(unixSec * 1000));
  } catch {
    const parts = getZonedDateParts(unixSec * 1000, safeTz);
    return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')} ${safeTz}`;
  }
}

/**
 * Formats remaining seconds until airing into a live countdown label.
 */
export function formatScheduleCountdown(
  airingAt: number,
  nowSec: number = Math.floor(Date.now() / 1000)
): {
  label: string;
  isAired: boolean;
} {
  const diff = airingAt - nowSec;
  if (diff <= 0) {
    return { label: 'Aired', isAired: true };
  }

  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const minutes = Math.floor((diff % 3600) / 60);
  const seconds = diff % 60;

  if (days > 0) {
    return { label: `in ${days}d ${hours}h`, isAired: false };
  }
  if (hours > 0) {
    return { label: `in ${hours}h ${minutes}m`, isAired: false };
  }
  if (minutes > 0) {
    return { label: `in ${minutes}m ${seconds}s`, isAired: false };
  }
  return { label: `in ${seconds}s`, isAired: false };
}
