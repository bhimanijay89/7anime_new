import type { AiringScheduleItem } from '@7anime/shared';
import { apiClient } from './apiClient';
import { AniListService } from './anilist';
import { cacheManager } from './cache';

export {
  assignEpisodesToCalendar,
  COMMON_TIMEZONES,
  computeWeeklyCalendar,
  detectUserTimeZone,
  formatLocalTime,
  formatScheduleCountdown,
  getTimeZoneDisplayLabel,
  getZonedDateParts,
  isValidTimeZone,
  zonedMidnightToUtcSec,
  type ScheduleDay,
  type TimeZoneOption,
  type WeeklyScheduleData,
} from '../utils/scheduleTimezone';

export class ScheduleService {
  /**
   * Fetches weekly schedule with automatic backend caching and client-side fallback.
   */
  public static async fetchWeeklySchedule(
    startSec: number,
    endSec: number
  ): Promise<AiringScheduleItem[]> {
    const cacheKey = `schedule:week:${startSec}:${endSec}`;

    return cacheManager.getOrFetch<AiringScheduleItem[]>(
      cacheKey,
      async () => {
        // 1. Try Backend API
        try {
          const res = await apiClient.getWeeklySchedule(startSec, endSec, 1, 50);
          if (res && Array.isArray(res.items) && res.items.length > 0) {
            return res.items;
          }
        } catch (backendErr) {
          console.warn('[ScheduleService] Backend schedule call failed, falling back to AniList direct:', backendErr);
        }

        // 2. Direct AniList fallback
        try {
          const direct = await AniListService.getWeeklySchedule(startSec, endSec, 1, 50);
          return direct.items || [];
        } catch (directErr) {
          console.error('[ScheduleService] Direct AniList schedule query failed:', directErr);
          throw directErr;
        }
      },
      {
        ttlMs: 10 * 60 * 1000, // 10 minutes
        staleTtlMs: 20 * 60 * 1000, // 20 minutes SWR
        tags: ['schedule'],
      }
    );
  }
}
