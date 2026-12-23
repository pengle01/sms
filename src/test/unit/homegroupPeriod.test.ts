import { describe, it, expect } from "vitest";
import {
  homegroupMeeting,
  shownPeriod,
  storedPeriodAt,
  isMeetingRow,
  isLessonCancelled,
  rowsForDay,
  dayMeeting,
  earlierRowOf,
} from "@/lib/homegroupPeriod";
import { homegroupRegisterDue } from "@/lib/attendanceLock";
import { ownHomegroups } from "@/server/homegroupPeriod";

describe("homegroup periods", () => {
  const insert = homegroupMeeting("INTERCALARY", 4)!;
  const replace = homegroupMeeting("HOMEGROUP_PERIOD", 4)!;

  it("recognises the two kinds of day, and nothing else", () => {
    expect(insert).toEqual({ inserts: [4], replaces: [], periods: [4], mode: "insert" });
    expect(replace).toEqual({ inserts: [], replaces: [4], periods: [4], mode: "replace" });
    expect(homegroupMeeting("INTERCALARY", null)).toMatchObject({ periods: [8], mode: "insert" });
    expect(homegroupMeeting("EXCURSION", 1)).toBeNull();
    expect(homegroupMeeting(null, null)).toBeNull();
  });

  it("insert mode shifts lessons at and after the meeting period", () => {
    expect([1, 3, 4, 7].map((p) => shownPeriod(p, insert))).toEqual([1, 3, 5, 8]);
    expect([1, 3, 5, 8].map((p) => storedPeriodAt(p, insert))).toEqual([1, 3, 4, 7]);
    expect(isLessonCancelled(4, insert)).toBe(false);
  });

  it("replace mode cancels only the meeting period and shifts nothing", () => {
    expect([1, 4, 7].map((p) => shownPeriod(p, replace))).toEqual([1, 4, 7]);
    expect(isLessonCancelled(4, replace)).toBe(true);
    expect(isLessonCancelled(5, replace)).toBe(false);
  });

  it("finds the meeting row", () => {
    expect(isMeetingRow(4, insert)).toBe(true);
    expect(isMeetingRow(5, insert)).toBe(false);
    expect(isMeetingRow(4, null)).toBe(false);
  });

  it("counts rows so the last lesson is never dropped", () => {
    expect(rowsForDay(7, insert)).toBe(8); // P7 moves to row 8
    expect(rowsForDay(3, insert)).toBe(4); // lessons end before the meeting
    expect(rowsForDay(7, replace)).toBe(7);
    expect(rowsForDay(3, homegroupMeeting("HOMEGROUP_PERIOD", 6))).toBe(6);
    expect(rowsForDay(0, insert)).toBe(4);
    expect(rowsForDay(7, null)).toBe(7);
  });
});

describe("homegroupRegisterDue", () => {
  it("is owed until someone takes it, and not by an absent teacher", () => {
    expect(homegroupRegisterDue({ hasHomegroupRegister: true, alreadyMarked: false, teacherAbsent: false })).toBe(true);
    expect(homegroupRegisterDue({ hasHomegroupRegister: true, alreadyMarked: true, teacherAbsent: false })).toBe(false);
    expect(homegroupRegisterDue({ hasHomegroupRegister: true, alreadyMarked: false, teacherAbsent: true })).toBe(false);
    expect(homegroupRegisterDue({ hasHomegroupRegister: false, alreadyMarked: false, teacherAbsent: false })).toBe(false);
  });
});

describe("ownHomegroups", () => {
  const a = { id: "g1", name: "Α11" };
  const b = { id: "g2", name: "Β21" };

  it("returns every homegroup, as homegroup teacher and as deputy", () => {
    expect(ownHomegroups({ homeroomGroups: [a], homeroomHeadGroups: [b] })).toEqual([a, b]);
    expect(ownHomegroups({ homeroomHeadGroups: [a, b] })).toEqual([a, b]);
  });

  it("lists a group once when the teacher is both its homegroup teacher and deputy", () => {
    expect(ownHomegroups({ homeroomGroups: [a], homeroomHeadGroups: [a, b] })).toEqual([a, b]);
  });

  it("returns nothing for no staff profile or no homegroups", () => {
    expect(ownHomegroups(null)).toEqual([]);
    expect(ownHomegroups({})).toEqual([]);
  });
});

describe("several homegroup periods in one day", () => {
  const entry = (type: string, intercalaryMeetingPeriod: number) => ({ type, intercalaryMeetingPeriod });

  it("is null without a homegroup entry, and one entry behaves as before", () => {
    expect(dayMeeting([])).toBeNull();
    expect(dayMeeting([entry("EXCURSION", 1)])).toBeNull();
    expect(dayMeeting([entry("HOMEGROUP_PERIOD", 4)])).toEqual(homegroupMeeting("HOMEGROUP_PERIOD", 4));
  });

  it("replaces two periods in a row", () => {
    const m = dayMeeting([entry("HOMEGROUP_PERIOD", 5), entry("HOMEGROUP_PERIOD", 6)])!;
    expect(m.periods).toEqual([5, 6]);
    expect([4, 5, 6, 7].map((p) => isMeetingRow(p, m))).toEqual([false, true, true, false]);
    expect([4, 5, 6, 7].map((p) => isLessonCancelled(p, m))).toEqual([false, true, true, false]);
    expect(storedPeriodAt(7, m)).toBe(7);
    expect(rowsForDay(7, m)).toBe(7);
  });

  it("inserts two periods in a row, moving the later lessons down two", () => {
    const m = dayMeeting([entry("INTERCALARY", 5), entry("INTERCALARY", 6)])!;
    expect(m.periods).toEqual([5, 6]);
    expect([4, 5, 6, 7].map((p) => shownPeriod(p, m))).toEqual([4, 7, 8, 9]);
    expect([4, 7, 8, 9].map((p) => storedPeriodAt(p, m))).toEqual([4, 5, 6, 7]);
    expect(rowsForDay(7, m)).toBe(9);
    expect(isLessonCancelled(5, m)).toBe(false);
  });

  it("mixes an inserted and a replacing period", () => {
    const m = dayMeeting([entry("INTERCALARY", 2), entry("HOMEGROUP_PERIOD", 4)])!;
    expect(m.mode).toBe("insert");
    expect(m.periods).toEqual([2, 5]); // timetable period 4 is shown on row 5
    expect(isMeetingRow(5, m)).toBe(true);
    expect(storedPeriodAt(5, m)).toBe(4);
    expect(isLessonCancelled(4, m)).toBe(true);
  });

  it("counts a period entered twice once", () => {
    expect(dayMeeting([entry("HOMEGROUP_PERIOD", 5), entry("HOMEGROUP_PERIOD", 5)])!.periods).toEqual([5]);
  });
});

describe("earlierRowOf", () => {
  const lesson = (slotPeriod: number) => ({ slotPeriod, intercalaryPeriod: null });
  it("keeps a lesson on its period on a normal or replacing day", () => {
    expect(earlierRowOf(lesson(3), null)).toBe(3);
    expect(earlierRowOf(lesson(6), homegroupMeeting("HOMEGROUP_PERIOD", 5))).toBe(6);
  });
  it("moves a lesson past an inserted period", () => {
    const m = homegroupMeeting("INTERCALARY", 4);
    expect([3, 4, 5].map((p) => earlierRowOf(lesson(p), m))).toEqual([3, 5, 6]);
  });
  it("keeps a homegroup register on its own row", () => {
    expect(earlierRowOf({ slotPeriod: null, intercalaryPeriod: 5 }, homegroupMeeting("INTERCALARY", 5))).toBe(5);
  });
  it("is null for a record with neither", () => {
    expect(earlierRowOf({ slotPeriod: null, intercalaryPeriod: null }, null)).toBeNull();
  });
});
