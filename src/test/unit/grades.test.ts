import { describe, it, expect } from "vitest";
import {
  parseGradePeriod,
  normalizeTestRemark,
  TEST_REMARK_MAX,
  isGradePeriod,
  isValidGradeValue,
  parseGradeInput,
  gradeColorClass,
  GRADE_PERIODS,
  parseGradesUnlocked,
  TERM_GRADE_MIN,
  gradeSchoolYear,
} from "@/lib/grades";

describe("grade periods", () => {
  it("recognises the grading periods", () => {
    expect(GRADE_PERIODS).toEqual(["TERM1", "TERM2"]);
    expect(isGradePeriod("TERM1")).toBe(true);
    expect(isGradePeriod("TERM2")).toBe(true);
    expect(isGradePeriod("FINAL")).toBe(false);
    expect(isGradePeriod("TERM3")).toBe(false);
    expect(isGradePeriod(undefined)).toBe(false);
  });

  it("defaults unknown values to TERM1", () => {
    expect(parseGradePeriod(undefined)).toBe("TERM1");
    expect(parseGradePeriod("bogus")).toBe("TERM1");
    expect(parseGradePeriod("TERM2")).toBe("TERM2");
  });
});

describe("isValidGradeValue", () => {
  it("accepts 0–20 inclusive", () => {
    expect(isValidGradeValue(0)).toBe(true);
    expect(isValidGradeValue(20)).toBe(true);
    expect(isValidGradeValue(13.5)).toBe(true);
  });
  it("rejects out-of-range and non-finite", () => {
    expect(isValidGradeValue(-1)).toBe(false);
    expect(isValidGradeValue(20.1)).toBe(false);
    expect(isValidGradeValue(NaN)).toBe(false);
    expect(isValidGradeValue(Infinity)).toBe(false);
  });
});

describe("parseGradeInput", () => {
  it("treats empty/whitespace as clearing the grade", () => {
    expect(parseGradeInput("")).toEqual({ ok: true, value: null });
    expect(parseGradeInput("   ")).toEqual({ ok: true, value: null });
  });
  it("parses valid numbers", () => {
    expect(parseGradeInput("15")).toEqual({ ok: true, value: 15 });
    expect(parseGradeInput(" 18.5 ")).toEqual({ ok: true, value: 18.5 });
    expect(parseGradeInput("0")).toEqual({ ok: true, value: 0 });
  });
  it("rejects invalid input", () => {
    expect(parseGradeInput("21")).toEqual({ ok: false });
    expect(parseGradeInput("-2")).toEqual({ ok: false });
    expect(parseGradeInput("abc")).toEqual({ ok: false });
  });
});

describe("term grades (1–20)", () => {
  it("rejects 0 but accepts 1 and 20", () => {
    expect(isValidGradeValue(0, TERM_GRADE_MIN)).toBe(false);
    expect(isValidGradeValue(0.5, TERM_GRADE_MIN)).toBe(false);
    expect(isValidGradeValue(1, TERM_GRADE_MIN)).toBe(true);
    expect(isValidGradeValue(20, TERM_GRADE_MIN)).toBe(true);
  });
  it("parses term grade input on the 1–20 scale", () => {
    expect(parseGradeInput("0", TERM_GRADE_MIN)).toEqual({ ok: false });
    expect(parseGradeInput("1", TERM_GRADE_MIN)).toEqual({ ok: true, value: 1 });
    expect(parseGradeInput("", TERM_GRADE_MIN)).toEqual({ ok: true, value: null });
    expect(parseGradeInput("21", TERM_GRADE_MIN)).toEqual({ ok: false });
  });
  it("leaves test grades on 0–20", () => {
    expect(parseGradeInput("0")).toEqual({ ok: true, value: 0 });
  });
});

describe("gradeColorClass", () => {
  it("maps grade bands to colours", () => {
    expect(gradeColorClass(18)).toBe("text-green-700");
    expect(gradeColorClass(14)).toBe("text-emerald-700");
    expect(gradeColorClass(11)).toBe("text-amber-700");
    expect(gradeColorClass(8)).toBe("text-red-700");
  });
});

describe("parseGradesUnlocked", () => {
  it("defaults to all terms locked", () => {
    expect(parseGradesUnlocked(null)).toEqual({ TERM1: false, TERM2: false });
    expect(parseGradesUnlocked(undefined)).toEqual({ TERM1: false, TERM2: false });
    expect(parseGradesUnlocked("")).toEqual({ TERM1: false, TERM2: false });
  });

  it("reads the stored unlock flags", () => {
    expect(parseGradesUnlocked('{"TERM1":true,"TERM2":false}')).toEqual({ TERM1: true, TERM2: false });
    expect(parseGradesUnlocked('{"TERM1":true,"TERM2":true}')).toEqual({ TERM1: true, TERM2: true });
  });

  it("ignores junk values and unknown keys", () => {
    expect(parseGradesUnlocked('{"TERM1":"yes","TERM3":true}')).toEqual({ TERM1: false, TERM2: false });
    expect(parseGradesUnlocked("not json")).toEqual({ TERM1: false, TERM2: false });
  });
});

describe("gradeSchoolYear", () => {
  it("keys a grade by the school year its term belongs to", () => {
    expect(gradeSchoolYear({ yearStart: new Date("2025-09-01T00:00:00Z") })).toBe("2025-2026");
    expect(gradeSchoolYear({ yearStart: new Date("2026-09-07T00:00:00Z") })).toBe("2026-2027");
  });

  it("uses the UTC start date, so a midnight start is not shifted into the previous year", () => {
    expect(gradeSchoolYear({ yearStart: new Date("2025-01-01T00:00:00Z") })).toBe("2025-2026");
  });
});

describe("normalizeTestRemark", () => {
  it("treats empty and whitespace-only input as no remark", () => {
    expect(normalizeTestRemark("")).toEqual({ ok: true, notes: null });
    expect(normalizeTestRemark("   \n ")).toEqual({ ok: true, notes: null });
    expect(normalizeTestRemark(null)).toEqual({ ok: true, notes: null });
  });

  it("trims and normalises line endings", () => {
    expect(normalizeTestRemark("  Καλή προσπάθεια\r\nΠρόσεξε τις πράξεις ")).toEqual({
      ok: true,
      notes: "Καλή προσπάθεια\nΠρόσεξε τις πράξεις",
    });
  });

  it("accepts a remark at the limit and rejects one over it", () => {
    expect(normalizeTestRemark("α".repeat(TEST_REMARK_MAX)).ok).toBe(true);
    expect(normalizeTestRemark("α".repeat(TEST_REMARK_MAX + 1))).toEqual({ ok: false, error: "tooLong" });
  });
});
