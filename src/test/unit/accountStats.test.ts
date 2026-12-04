import { describe, it, expect } from "vitest";
import { accountStatsByYear, percentOf } from "@/lib/accountStats";

describe("accountStatsByYear", () => {
  it("returns all three years even with no students", () => {
    expect(accountStatsByYear([])).toEqual([
      { grade: 1, students: 0, studentAccounts: 0, withGuardian: 0 },
      { grade: 2, students: 0, studentAccounts: 0, withGuardian: 0 },
      { grade: 3, students: 0, studentAccounts: 0, withGuardian: 0 },
    ]);
  });

  it("counts students, redeemed student codes and connected guardians per year", () => {
    const claimed = new Date("2026-10-01T08:00:00Z");
    const stats = accountStatsByYear([
      { grade: 1, studentClaimedAt: claimed, guardianClaims: 2 },
      { grade: 1, studentClaimedAt: null, guardianClaims: 1 },
      { grade: 1, studentClaimedAt: null, guardianClaims: 0 },
      { grade: 2, studentClaimedAt: claimed, guardianClaims: 0 },
    ]);
    expect(stats[0]).toEqual({ grade: 1, students: 3, studentAccounts: 1, withGuardian: 2 });
    expect(stats[1]).toEqual({ grade: 2, students: 1, studentAccounts: 1, withGuardian: 0 });
    expect(stats[2]).toEqual({ grade: 3, students: 0, studentAccounts: 0, withGuardian: 0 });
  });

  it("counts a student without an access code as having no account", () => {
    const [y1] = accountStatsByYear([{ grade: 1, studentClaimedAt: undefined, guardianClaims: undefined }]);
    expect(y1).toEqual({ grade: 1, students: 1, studentAccounts: 0, withGuardian: 0 });
  });

  it("ignores students with no homegroup or an unknown year", () => {
    const stats = accountStatsByYear([
      { grade: null, studentClaimedAt: new Date(), guardianClaims: 1 },
      { grade: 4, studentClaimedAt: new Date(), guardianClaims: 1 },
    ]);
    expect(stats.every((s) => s.students === 0)).toBe(true);
  });
});

describe("percentOf", () => {
  it("rounds to a whole percentage", () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(2, 3)).toBe(67);
  });

  it("returns 0 for an empty year", () => {
    expect(percentOf(0, 0)).toBe(0);
  });
});
