// «Δήλωση επιλεγόμενων μαθημάτων»: Α΄-year students choose next year's
// electives. Pure rules — no DB — unit-tested in electives.test.ts.

import { stripDiacritics } from "@/lib/textSearch";
import { foldName } from "@/lib/visitHours";

export const ELECTIVES_KEY = "electives";
/** Only first-year students declare (for their Β΄ year). */
export const ELECTIVES_GRADE = 1;

export const ELECTIVE_CATEGORIES = ["ΕΜΒ", "ΕΜΠ", "ΕΞΕ"] as const;
export type ElectiveCategory = (typeof ELECTIVE_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<ElectiveCategory, string> = {
  ΕΜΒ: "Εμβάθυνσης",
  ΕΜΠ: "Εμπλουτισμού",
  ΕΞΕ: "Εξειδίκευσης",
};

/** The theoretical κατευθύνσεις (Θ.Κ.); every other one is practical (Π.Κ.). */
export const THEORETICAL_SPECS = ["ΘΕΔ", "ΘΕΓ", "ΘΒΣ"];

export interface ElectiveLimits {
  /** Exact total of periods per κατεύθυνση; `default` for any not listed. */
  [spec: string]: number;
  default: number;
}

export const DEFAULT_LIMITS: ElectiveLimits = { ΘΕΔ: 7, ΘΕΓ: 7, ΘΒΣ: 5, default: 4 };

export interface ElectivesConfig {
  open: boolean;
  /** Last day to declare, "YYYY-MM-DD" (inclusive, local time); null = no deadline set. */
  deadline: string | null;
  /** The school year the choices are for, e.g. "2027-2028". */
  schoolYear: string;
  /** Printed at the foot of the form (where/when to hand it in). */
  deliveryNote: string;
  limits: ElectiveLimits;
}

export const DEFAULT_ELECTIVES_CONFIG: ElectivesConfig = {
  open: false,
  deadline: null,
  schoolYear: "",
  deliveryNote: "",
  limits: DEFAULT_LIMITS,
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The stored setting; anything malformed falls back to the defaults. */
export function parseElectivesConfig(raw: string | null | undefined): ElectivesConfig {
  if (!raw) return DEFAULT_ELECTIVES_CONFIG;
  try {
    const v = JSON.parse(raw) as Partial<ElectivesConfig>;
    const limits: ElectiveLimits = { ...DEFAULT_LIMITS };
    if (v.limits && typeof v.limits === "object") {
      for (const [k, n] of Object.entries(v.limits)) {
        if (Number.isInteger(n) && (n as number) > 0) limits[k] = n as number;
      }
    }
    return {
      open: v.open === true,
      deadline: typeof v.deadline === "string" && ISO_DATE.test(v.deadline) ? v.deadline : null,
      schoolYear: typeof v.schoolYear === "string" ? v.schoolYear.trim() : "",
      deliveryNote: typeof v.deliveryNote === "string" ? v.deliveryNote.trim() : "",
      limits,
    };
  } catch {
    return DEFAULT_ELECTIVES_CONFIG;
  }
}

/** Comparable form of a κατεύθυνση code (accents, case, Latin look-alikes). */
export function specKey(spec: string): string {
  return foldName(spec);
}

/** The homegroup's κατεύθυνση: its name without the trailing number/letter («ΜΟ1α» → «ΜΟ»). */
export function specOfGroup(groupName: string | null | undefined): string | null {
  const name = (groupName ?? "").trim();
  if (!name) return null;
  const m = name.match(/^(\D+?)\s*\d/);
  return (m ? m[1]! : name).trim() || null;
}

export function isTheoretical(spec: string): boolean {
  return THEORETICAL_SPECS.some((s) => specKey(s) === specKey(spec));
}

/** The exact number of periods each list must add up to for this κατεύθυνση. */
export function limitFor(spec: string, limits: ElectiveLimits = DEFAULT_LIMITS): number {
  const hit = Object.entries(limits).find(([k]) => k !== "default" && specKey(k) === specKey(spec));
  return hit ? hit[1] : limits.default;
}

export interface ElectiveCourseLite {
  id: string;
  name: string;
  category: string;
  periods: number;
  specs: string[];
  sortOrder: number;
}

export function courseAllowed(course: Pick<ElectiveCourseLite, "specs">, spec: string): boolean {
  const k = specKey(spec);
  return course.specs.some((s) => specKey(s) === k);
}

/** The courses this κατεύθυνση may choose, in catalogue order. */
export function coursesForSpec<C extends ElectiveCourseLite>(catalogue: C[], spec: string): C[] {
  return catalogue.filter((c) => courseAllowed(c, spec)).sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Every κατεύθυνση the catalogue covers: the theoretical ones first, the rest in catalogue order. */
export function catalogueSpecs(catalogue: Pick<ElectiveCourseLite, "specs">[]): string[] {
  const byKey = new Map<string, string>();
  for (const spec of catalogue.flatMap((c) => c.specs)) if (!byKey.has(specKey(spec))) byKey.set(specKey(spec), spec);
  const all = [...byKey.values()];
  return [...all.filter(isTheoretical), ...all.filter((s) => !isTheoretical(s))];
}

/** Consecutive runs of the same category, for headings. */
export function groupByCategory<C extends { category: string }>(courses: C[]): { category: string; courses: C[] }[] {
  const out: { category: string; courses: C[] }[] = [];
  for (const c of courses) {
    const last = out[out.length - 1];
    if (last && last.category === c.category) last.courses.push(c);
    else out.push({ category: c.category, courses: [c] });
  }
  return out;
}

export function totalPeriods(ids: string[], byId: Map<string, { periods: number }>): number {
  return ids.reduce((sum, id) => sum + (byId.get(id)?.periods ?? 0), 0);
}

/** Whether adding a course keeps the list within the limit (the form's rule). */
export function canAdd(currentTotal: number, coursePeriods: number, limit: number): boolean {
  return currentTotal + coursePeriods <= limit;
}

export type DeclarationError =
  | { list: "main" | "alt"; error: "empty" }
  | { list: "main" | "alt"; error: "unknownCourse" }
  | { list: "main" | "alt"; error: "notAllowed" }
  | { list: "main" | "alt"; error: "repeated" }
  | { list: "main" | "alt"; error: "wrongTotal"; total: number; limit: number };

/**
 * Checks a declaration: each list non-empty, every course in the catalogue and
 * allowed for the κατεύθυνση, no course twice in one list, and each list adding
 * up to exactly the limit. The same course may appear in both lists.
 */
export function validateDeclaration(input: {
  catalogue: ElectiveCourseLite[];
  spec: string;
  limits?: ElectiveLimits;
  main: string[];
  alt: string[];
}): DeclarationError[] {
  const byId = new Map(input.catalogue.map((c) => [c.id, c]));
  const limit = limitFor(input.spec, input.limits);
  const errors: DeclarationError[] = [];
  for (const list of ["main", "alt"] as const) {
    const ids = input[list];
    if (ids.length === 0) {
      errors.push({ list, error: "empty" });
      continue;
    }
    if (new Set(ids).size !== ids.length) errors.push({ list, error: "repeated" });
    if (ids.some((id) => !byId.has(id))) {
      errors.push({ list, error: "unknownCourse" });
      continue;
    }
    if (ids.some((id) => !courseAllowed(byId.get(id)!, input.spec))) errors.push({ list, error: "notAllowed" });
    const total = totalPeriods(ids, byId);
    if (total !== limit) errors.push({ list, error: "wrongTotal", total, limit });
  }
  return errors;
}

export type DeclarationState = "notOpen" | "open" | "closed";

/**
 * notOpen: the admin hasn't opened it (or no deadline is set); open: until the
 * end of the deadline day; closed: the deadline has passed. `today` is the
 * local "YYYY-MM-DD" (localDateStr(), which follows the dev test date).
 */
export function declarationState(config: ElectivesConfig, today: string): DeclarationState {
  if (!config.open || !config.deadline) return "notOpen";
  return today <= config.deadline ? "open" : "closed";
}

export interface ChosenCourse {
  courseId: string;
  name: string;
  category: string;
  periods: number;
}

/** The stored snapshot of a list, in the order chosen. */
export function snapshotOf(ids: string[], catalogue: ElectiveCourseLite[]): ChosenCourse[] {
  const byId = new Map(catalogue.map((c) => [c.id, c]));
  return ids.flatMap((id) => {
    const c = byId.get(id);
    return c ? [{ courseId: c.id, name: c.name, category: c.category, periods: c.periods }] : [];
  });
}

/** Reads a stored snapshot back defensively (it is JSON in the database). */
export function readSnapshot(raw: unknown): ChosenCourse[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    if (typeof o.name !== "string" || typeof o.periods !== "number") return [];
    return [{
      courseId: typeof o.courseId === "string" ? o.courseId : "",
      name: o.name,
      category: typeof o.category === "string" ? o.category : "",
      periods: o.periods,
    }];
  });
}

export interface Submitter {
  role: "STUDENT" | "PARENT";
  name: string | null;
}

/** «μαθητή/τρια» / «γονέα/κηδεμόνα (Μαρία Παπά)» — who submitted, for the form, export and notifications. */
export function submitterLabel(by: Submitter | null): string | null {
  if (!by) return null;
  if (by.role === "STUDENT") return "μαθητή/τρια";
  return by.name ? `γονέα/κηδεμόνα (${by.name})` : "γονέα/κηδεμόνα";
}

/** Who hears of a submission: the student and their parents, never the one who submitted. */
export function electivesRecipients(input: {
  student: { id: string; userId: string };
  parentUserIds: string[];
  submitterId: string;
}): { userId: string; linkUrl: string }[] {
  const all = [
    { userId: input.student.userId, linkUrl: "/student/electives" },
    ...[...new Set(input.parentUserIds)].map((userId) => ({ userId, linkUrl: `/parent/children/${input.student.id}/electives` })),
  ];
  return all.filter((r) => r.userId !== input.submitterId);
}

/** «Μαθηματικά (4 ώρ.)» — how a chosen course is written in lists and exports. */
export function chosenLabel(c: { name: string; periods: number }): string {
  return `${c.name} (${c.periods} ώρ.)`;
}

// ─── Catalogue upload ─────────────────────────────────────────────────────────

export interface ParsedCourse {
  name: string;
  category: ElectiveCategory;
  periods: number;
  specs: string[];
}

export type CatalogueParse =
  | { ok: true; courses: ParsedCourse[]; errors: { row: number; error: "category" | "periods" | "specs" }[] }
  | { ok: false; error: "empty" | "missingColumns" };

const norm = (h: string) => stripDiacritics(h).toLowerCase().trim();

const CATEGORY_WORD: Record<ElectiveCategory, string> = { ΕΜΒ: "εμβαθ", ΕΜΠ: "εμπλουτ", ΕΞΕ: "εξειδ" };

/** «ΕΜΒ» or the word («Εμβάθυνσης», «Μαθήματα Εμβάθυνσης»…). */
function toCategory(v: unknown): ElectiveCategory | null {
  const k = norm(String(v ?? ""));
  if (!k) return null;
  return ELECTIVE_CATEGORIES.find((c) => k === norm(c) || k.includes(CATEGORY_WORD[c])) ?? null;
}

/**
 * The catalogue sheet: «Μάθημα», «Κατηγορία» (ΕΜΒ/ΕΜΠ/ΕΞΕ or the word),
 * «Περίοδοι» and «Κατευθύνσεις» (codes separated by commas or spaces).
 * Headers are matched without accents or case. Blank rows are skipped;
 * a row with a bad cell is reported and left out.
 */
export function parseElectiveCatalogue(rows: readonly Record<string, unknown>[]): CatalogueParse {
  if (rows.length === 0) return { ok: false, error: "empty" };
  const headers = Object.keys(rows[0]!);
  const col = (re: RegExp) => headers.find((h) => re.test(norm(h)));
  const nameCol = col(/^μαθημα/);
  const catCol = col(/^κατηγορ/);
  const perCol = col(/^(περιοδ|ωρ)/);
  const specCol = col(/^κατευθυν/);
  if (!nameCol || !catCol || !perCol || !specCol) return { ok: false, error: "missingColumns" };

  const courses: ParsedCourse[] = [];
  const errors: { row: number; error: "category" | "periods" | "specs" }[] = [];
  rows.forEach((r, i) => {
    const name = String(r[nameCol] ?? "").trim().replace(/\s+/g, " ");
    const rawPeriods = String(r[perCol] ?? "").trim();
    const rawSpecs = String(r[specCol] ?? "").trim();
    if (!name && !rawPeriods && !rawSpecs) return; // blank row
    const row = i + 2; // header is row 1
    const category = toCategory(r[catCol]);
    if (!category) return void errors.push({ row, error: "category" });
    const periods = Number(rawPeriods.replace(",", "."));
    if (!name || !Number.isInteger(periods) || periods <= 0) return void errors.push({ row, error: "periods" });
    const specs = [...new Set(rawSpecs.split(/[\s,;/]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];
    if (specs.length === 0) return void errors.push({ row, error: "specs" });
    courses.push({ name, category, periods, specs });
  });
  return { ok: true, courses, errors };
}

/**
 * Identifies a lesson across catalogue uploads (each upload gives its rows new
 * ids). Same-named lessons differ by category or periods.
 */
export function courseKey(c: { name: string; category: string; periods: number }): string {
  return `${c.name}|${c.category}|${c.periods}`;
}

/** The ids, in the current catalogue, of the lessons in a stored list (those no longer offered are dropped). */
export function currentIds(list: ChosenCourse[], offered: ElectiveCourseLite[]): string[] {
  const byKey = new Map(offered.map((c) => [courseKey(c), c.id]));
  return list.flatMap((c) => byKey.get(courseKey(c)) ?? []);
}

// ─── Export ───────────────────────────────────────────────────────────────────

export interface CourseRoster<D> {
  course: { name: string; category: string; periods: number };
  /** Everyone who chose it, in the declarations' order, with the list(s) it was in. */
  students: { declaration: D; main: boolean; alt: boolean }[];
}

/** Who chose each lesson, keyed by courseKey. */
export function courseRosters<D extends { main: ChosenCourse[]; alt: ChosenCourse[] }>(
  declarations: D[],
): Map<string, CourseRoster<D>> {
  const rosters = new Map<string, CourseRoster<D>>();
  for (const declaration of declarations) {
    const inMain = new Set(declaration.main.map(courseKey));
    const inAlt = new Set(declaration.alt.map(courseKey));
    const chosen = new Map([...declaration.main, ...declaration.alt].map((c) => [courseKey(c), c]));
    for (const [key, c] of chosen) {
      const roster = rosters.get(key) ?? { course: { name: c.name, category: c.category, periods: c.periods }, students: [] };
      roster.students.push({ declaration, main: inMain.has(key), alt: inAlt.has(key) });
      rosters.set(key, roster);
    }
  }
  return rosters;
}

/** One column per lesson: «Επιλογή 1», «Επιλογή 2»… blank past the end of the list. */
export function lessonColumns(prefix: string, list: ChosenCourse[], count: number): Record<string, string> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`${prefix} ${i + 1}`, list[i] ? chosenLabel(list[i]) : ""]),
  );
}

const SHEET_NAME_MAX = 31;

/**
 * An Excel-safe, unique sheet name: no : \ / ? * [ ], no quote at either end,
 * at most 31 characters. Adds the name to `used` (case-insensitive, as in Excel).
 */
export function lessonSheetName(course: { name: string; periods: number }, used: Set<string>): string {
  const base =
    course.name.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").replace(/^['\s]+|['\s]+$/g, "") || "Μάθημα";
  for (let n = 1; ; n++) {
    const suffix = ` ${course.periods}ω${n > 1 ? ` (${n})` : ""}`;
    const name = base.slice(0, SHEET_NAME_MAX - suffix.length).trimEnd() + suffix;
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      return name;
    }
  }
}
