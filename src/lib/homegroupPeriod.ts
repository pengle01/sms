// Homegroup periods («Υπευθυνότητα Τμήματος») — the period of a day when every
// homegroup meets its homegroup teacher. Two kinds, both set by the admin as a
// calendar day with a meeting period (a day may have several, e.g. two in a row):
//   • INTERCALARY (Εμβόλιμη) — the period is INSERTED; that day's lessons from
//     the meeting period on happen one period later.
//   • HOMEGROUP_PERIOD — the period REPLACES the lessons at that period, which
//     are cancelled for everyone.
// Lessons keep their stored timetable period either way; these helpers map
// between stored periods and the rows shown on a day. Pure — unit-tested in
// homegroupPeriod.test.ts.

/**
 * A day's homegroup periods. `inserts` are the rows of inserted periods as the
 * day shows them; `replaces` are the timetable periods whose lessons are
 * cancelled. `periods` are all of them as shown rows — the homegroup register
 * of each is stored under its row. `mode` is "insert" when any is inserted
 * (the day then follows the longer bell schedule).
 */
export type HomegroupMeeting = {
  inserts: number[];
  replaces: number[];
  periods: number[];
  mode: "insert" | "replace";
};

export const DEFAULT_MEETING_PERIOD = 8;

const sorted = (list: Iterable<number>) => [...new Set(list)].sort((a, b) => a - b);

function build(inserts: number[], replaces: number[]): HomegroupMeeting {
  const m: HomegroupMeeting = { inserts: sorted(inserts), replaces: sorted(replaces), periods: [], mode: inserts.length > 0 ? "insert" : "replace" };
  m.periods = sorted([...m.inserts, ...m.replaces.map((p) => shownPeriod(p, m))]);
  return m;
}

/** One calendar entry's homegroup meeting, or null when it isn't one. */
export function homegroupMeeting(
  dayType: string | null | undefined,
  meetingPeriod: number | null | undefined,
): HomegroupMeeting | null {
  const period = meetingPeriod ?? DEFAULT_MEETING_PERIOD;
  if (dayType === "INTERCALARY") return build([period], []);
  if (dayType === "HOMEGROUP_PERIOD") return build([], [period]);
  return null;
}

/** Every homegroup period of a day, from all its calendar entries; null when there is none. */
export function dayMeeting(
  entries: readonly { type: string | null | undefined; intercalaryMeetingPeriod: number | null | undefined }[],
): HomegroupMeeting | null {
  const parts = entries.flatMap((e) => homegroupMeeting(e.type, e.intercalaryMeetingPeriod) ?? []);
  if (parts.length === 0) return null;
  return build(parts.flatMap((p) => p.inserts), parts.flatMap((p) => p.replaces));
}

/** The row a stored lesson period is shown on that day: each inserted period at or before it pushes it down one. */
export function shownPeriod(stored: number, m: HomegroupMeeting | null): number {
  let row = stored;
  for (const insert of m?.inserts ?? []) if (insert <= row) row++;
  return row;
}

/** The stored lesson period behind a shown row (not meaningful for an inserted row itself). */
export function storedPeriodAt(shown: number, m: HomegroupMeeting | null): number {
  return shown - (m?.inserts.filter((i) => i < shown).length ?? 0);
}

/** True when the shown row is a homegroup meeting. */
export function isMeetingRow(shown: number, m: HomegroupMeeting | null): boolean {
  return m !== null && m.periods.includes(shown);
}

/** A lesson that doesn't happen that day: replaced by a homegroup period. */
export function isLessonCancelled(stored: number, m: HomegroupMeeting | null): boolean {
  return !!m && m.replaces.includes(stored);
}

/** How many rows a day shows, given the teacher's last stored lesson period. */
export function rowsForDay(maxStored: number, m: HomegroupMeeting | null): number {
  if (!m) return maxStored;
  return Math.max(maxStored > 0 ? shownPeriod(maxStored, m) : 0, ...m.periods);
}

/**
 * The row an attendance record is shown on that day: a lesson's timetable
 * period moved past any inserted periods; a homegroup register's own row
 * (it is stored as one). Null for a record with neither.
 */
export function earlierRowOf(
  row: { slotPeriod: number | null; intercalaryPeriod: number | null },
  m: HomegroupMeeting | null,
): number | null {
  if (row.slotPeriod != null) return shownPeriod(row.slotPeriod, m);
  return row.intercalaryPeriod;
}
