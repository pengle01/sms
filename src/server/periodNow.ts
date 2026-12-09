// Which period of today is under way — from the bell schedule («Ωράριο
// περιόδων»), the weekday's number of periods and any homegroup period.

import { getBellSchedule, getPeriodsPerDay, periodsForDow } from "@/lib/schoolConfig";
import { getHomegroupMeetingForDate } from "@/lib/calendar";
import { dayRowTimes, nicosiaMinutes, periodNow } from "@/lib/bellSchedule";
import { rowsForDay, storedPeriodAt, type HomegroupMeeting } from "@/lib/homegroupPeriod";

export interface TodayPeriods {
  /** Weekday 1–5 the day follows (a weekend shows Monday). */
  dow: number;
  /** Rows shown today: the lessons plus an inserted homegroup period. */
  rows: number;
  /** The row under way now; the next one during a break. */
  currentRow: number;
  /** The timetable period behind that row (lessons keep their stored period). */
  currentStored: number;
  meeting: HomegroupMeeting | null;
}

/** `date` is today's UTC midnight; `dow` its weekday (1–5). */
export async function todayPeriods(date: Date, dow: number): Promise<TodayPeriods> {
  const [perDay, bell, meeting] = await Promise.all([
    getPeriodsPerDay(),
    getBellSchedule(),
    getHomegroupMeetingForDate(date),
  ]);
  const rows = rowsForDay(periodsForDow(perDay, dow).length, meeting);
  const times = dayRowTimes(bell, dow, rows, meeting);
  // The real clock: the dev test date fakes the day, never the time of day.
  const currentRow = Math.min(rows, periodNow(times, nicosiaMinutes(new Date())));
  return { dow, rows, currentRow, currentStored: storedPeriodAt(currentRow, meeting), meeting };
}
