// The periods the timetable marks «---»: the teacher is not at school or has
// something else to do. Everything that looks for a free teacher reads them here.

import { db } from "@/server/db";

export interface UnavailablePeriod {
  staffName: string;
  /** Every profile carrying that timetable name (normally one). */
  staffIds: string[];
  dayOfWeek: number;
  period: number;
}

/** All marked periods, or one weekday's (1–5). */
export async function loadUnavailability(dayOfWeek?: number): Promise<UnavailablePeriod[]> {
  const [marks, profiles] = await Promise.all([
    db.staffUnavailability.findMany({
      where: dayOfWeek === undefined ? {} : { dayOfWeek },
      select: { staffName: true, dayOfWeek: true, period: true },
    }),
    db.staffProfile.findMany({ where: { scheduleName: { not: null } }, select: { id: true, scheduleName: true } }),
  ]);
  const ids = new Map<string, string[]>();
  for (const p of profiles) {
    const name = p.scheduleName!.trim();
    ids.set(name, [...(ids.get(name) ?? []), p.id]);
  }
  return marks.map((m) => ({ ...m, staffIds: ids.get(m.staffName) ?? [] }));
}

/** One weekday's marks as `${staffId}:${period}`. */
export async function unavailableOn(dayOfWeek: number): Promise<Set<string>> {
  const marks = await loadUnavailability(dayOfWeek);
  return new Set(marks.flatMap((m) => m.staffIds.map((id) => `${id}:${m.period}`)));
}

/** One teacher's marks over the week, as `${dayOfWeek}:${period}`. */
export async function unavailableWeek(staffName: string | null | undefined): Promise<Set<string>> {
  const name = staffName?.trim();
  if (!name) return new Set();
  const marks = await db.staffUnavailability.findMany({
    where: { staffName: name },
    select: { dayOfWeek: true, period: true },
  });
  return new Set(marks.map((m) => `${m.dayOfWeek}:${m.period}`));
}
