// Account activation per school year (admin students page) — pure, unit-tested
// in accountStats.test.ts.
//
// A student "has an account" once they redeemed their access code
// (StudentAccessCode.studentClaimedAt); every imported student already has a
// User row, so that alone says nothing. A family is connected when at least one
// guardian redeemed the same code (guardianClaims > 0).

export const SCHOOL_YEARS = [1, 2, 3] as const;

export interface AccountStatRow {
  grade: number | null | undefined;
  studentClaimedAt: Date | string | null | undefined;
  guardianClaims: number | null | undefined;
}

export interface YearAccountStats {
  grade: number;
  students: number;
  studentAccounts: number;
  withGuardian: number;
}

/** One entry per school year (1–3, always present); rows outside them are ignored. */
export function accountStatsByYear(rows: AccountStatRow[]): YearAccountStats[] {
  const stats = new Map<number, YearAccountStats>(
    SCHOOL_YEARS.map((g) => [g, { grade: g, students: 0, studentAccounts: 0, withGuardian: 0 }]),
  );
  for (const r of rows) {
    const s = r.grade != null ? stats.get(r.grade) : undefined;
    if (!s) continue;
    s.students++;
    if (r.studentClaimedAt) s.studentAccounts++;
    if ((r.guardianClaims ?? 0) > 0) s.withGuardian++;
  }
  return [...stats.values()];
}

/** Whole-number percentage; 0 when there is nobody to count. */
export function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}
