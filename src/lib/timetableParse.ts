// Pure parsers for the timetable Excel import. No DB / IO — unit-tested in
// src/test/unit/timetableParse.test.ts.

/**
 * Parse a timetable detail cell into { room, courseName }.
 *
 * Two shapes occur in the ministry export:
 *   "112 / Ψηφ.Ηλεκτρονικά I (2)"  → regular lesson; the "(2)" (weekly hours)
 *                                     is stripped.
 *   "8/Στηριξή"                    → support (ΣΤΗΡ) lesson; NO parenthetical,
 *                                     and often no space around the slash.
 *
 * The trailing "(…)" is therefore OPTIONAL — requiring it silently dropped the
 * parenthesis-less support periods on import. Returns null when there is no
 * "room / course" separator at all (blank / summary cells).
 */
export function parseCourseCell(cell: string): { room: string; courseName: string } | null {
  const m = cell.match(/^(.+?)\s*\/\s*(.+?)\s*(?:\(.*\))?\s*$/);
  if (!m) return null;
  return { room: m[1]!.trim(), courseName: m[2]!.trim() };
}

export type TimetableCell =
  | { kind: "empty" }
  /** «***»: the 8th column of a 7-period day — no such period. */
  | { kind: "padding" }
  /** «---»: the teacher is not available then. */
  | { kind: "unavailable" }
  /** A class with no readable "room / lesson" under it. */
  | { kind: "unreadable" }
  | { kind: "lesson"; groupName: string; room: string; courseName: string };

// The symbols only, however spaced or repeated («--- / ---»); any dash Excel may
// have put in. A single dash is too little to go on.
const bare = (cell: string) => cell.replace(/[\s/]/g, "");
const isDashes = (cell: string) => /^[-‐‑‒–—−]{2,}$/.test(bare(cell));
const isStars = (cell: string) => /^\*{2,}$/.test(bare(cell));

/**
 * What one period of a teacher holds: the class from the top row and
 * "room / lesson" from the bottom one. A mark may be in either row or both; a
 * mark against a real class or lesson is contradictory, so it is reported
 * rather than guessed at.
 */
export function readTimetableCell(top: unknown, bottom: unknown): TimetableCell {
  const group = String(top ?? "").trim();
  const detail = String(bottom ?? "").trim();
  const isMark = (c: string) => isDashes(c) || isStars(c);

  if (isMark(group)) {
    if (!isMark(detail) && parseCourseCell(detail)) return { kind: "unreadable" };
    return { kind: isStars(group) ? "padding" : "unavailable" };
  }
  if (!group) return isDashes(detail) ? { kind: "unavailable" } : isStars(detail) ? { kind: "padding" } : { kind: "empty" };
  if (!detail) return { kind: "empty" };
  const parsed = isMark(detail) ? null : parseCourseCell(detail);
  return parsed ? { kind: "lesson", groupName: group, ...parsed } : { kind: "unreadable" };
}
