import { describe, it, expect } from "vitest";
import { parseCourseCell, readTimetableCell } from "@/lib/timetableParse";

describe("parseCourseCell", () => {
  it("parses a regular lesson and strips the weekly-hours parenthetical", () => {
    expect(parseCourseCell("112 / Ψηφ.Ηλεκτρονικά I (2)")).toEqual({
      room: "112",
      courseName: "Ψηφ.Ηλεκτρονικά I",
    });
  });

  it("parses a support (ΣΤΗΡ) lesson with NO parenthetical and no spacing", () => {
    // Regression: this was dropped before — the trailing "(…)" was mandatory.
    expect(parseCourseCell("8/Στηριξή")).toEqual({ room: "8", courseName: "Στηριξή" });
  });

  it("tolerates spacing around the slash either way", () => {
    expect(parseCourseCell("24 / Ψηφ.Ηλεκτρονικά I (2)")).toEqual({
      room: "24",
      courseName: "Ψηφ.Ηλεκτρονικά I",
    });
    expect(parseCourseCell("12 / Στηριξή")).toEqual({ room: "12", courseName: "Στηριξή" });
  });

  it("returns null for cells without a room/course separator", () => {
    expect(parseCourseCell("Στηριξή")).toBeNull();
    expect(parseCourseCell("")).toBeNull();
  });
});

describe("readTimetableCell", () => {
  it("reads a lesson from the two rows", () => {
    expect(readTimetableCell(" ΗΥ1 ", "112 / Δίκτυα (2)")).toEqual({ kind: "lesson", groupName: "ΗΥ1", room: "112", courseName: "Δίκτυα" });
  });

  it("reads --- as not available, in either row or both", () => {
    for (const [top, bottom] of [["---", ""], ["", "---"], ["---", "---"], [" - - - ", "--- / ---"], ["–––", undefined], ["—--", "Συντονισμός"]]) {
      expect(readTimetableCell(top, bottom)).toEqual({ kind: "unavailable" });
    }
  });

  it("reads *** as the missing 8th period, not as unavailable", () => {
    for (const [top, bottom] of [["***", ""], ["", "***"], ["***", "***"], ["***", "*** / ***"]]) {
      expect(readTimetableCell(top, bottom)).toEqual({ kind: "padding" });
    }
  });

  it("leaves a free period and a lone class as empty", () => {
    expect(readTimetableCell("", "")).toEqual({ kind: "empty" });
    expect(readTimetableCell(undefined, undefined)).toEqual({ kind: "empty" });
    expect(readTimetableCell("ΗΥ1", "")).toEqual({ kind: "empty" });
  });

  it("reports a mark that contradicts a real class or lesson, never inventing a class", () => {
    expect(readTimetableCell("ΗΥ1", "---")).toEqual({ kind: "unreadable" });
    expect(readTimetableCell("***", "112 / Δίκτυα (2)")).toEqual({ kind: "unreadable" });
    expect(readTimetableCell("ΗΥ1", "χωρίς αίθουσα")).toEqual({ kind: "unreadable" });
  });
});
