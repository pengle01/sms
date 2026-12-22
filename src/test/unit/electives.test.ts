import { describe, it, expect } from "vitest";
import {
  electivesRecipients,
  submitterLabel,
  specOfGroup,
  limitFor,
  isTheoretical,
  catalogueSpecs,
  coursesForSpec,
  groupByCategory,
  validateDeclaration,
  canAdd,
  declarationState,
  parseElectivesConfig,
  parseElectiveCatalogue,
  courseKey,
  courseRosters,
  currentIds,
  lessonColumns,
  lessonSheetName,
  snapshotOf,
  readSnapshot,
  DEFAULT_ELECTIVES_CONFIG,
  type ElectiveCourseLite,
} from "@/lib/electives";

const course = (id: string, periods: number, specs: string[], category = "ΕΜΠ", sortOrder = 0): ElectiveCourseLite => ({
  id,
  name: `Μάθημα ${id}`,
  category,
  periods,
  specs,
  sortOrder,
});

describe("specOfGroup", () => {
  it("drops the trailing number and section letter", () => {
    expect(specOfGroup("ΗΥ1")).toBe("ΗΥ");
    expect(specOfGroup("ΜΟ1α")).toBe("ΜΟ");
    expect(specOfGroup("ΞΕ1δ")).toBe("ΞΕ");
    expect(specOfGroup("ΘΒΣ1")).toBe("ΘΒΣ");
  });

  it("keeps a name with no number and rejects empty input", () => {
    expect(specOfGroup("ΕΓ")).toBe("ΕΓ");
    expect(specOfGroup("")).toBeNull();
    expect(specOfGroup(null)).toBeNull();
  });
});

describe("limitFor / isTheoretical", () => {
  it("uses the per-κατεύθυνση limit and the default for the rest", () => {
    expect(limitFor("ΘΒΣ")).toBe(5);
    expect(limitFor("ΘΕΔ")).toBe(7);
    expect(limitFor("ΘΕΓ")).toBe(7);
    expect(limitFor("ΗΥ")).toBe(4);
  });

  it("matches codes typed with Latin look-alike letters", () => {
    expect(limitFor("ΘBΣ")).toBe(5);
  });

  it("tells theoretical from practical κατευθύνσεις", () => {
    expect(isTheoretical("ΘΕΔ")).toBe(true);
    expect(isTheoretical("ΜΟ")).toBe(false);
  });
});

describe("coursesForSpec / groupByCategory", () => {
  const catalogue = [
    course("c", 2, ["ΗΥ"], "ΕΞΕ", 3),
    course("a", 4, ["ΘΕΔ", "ΗΥ"], "ΕΜΒ", 1),
    course("b", 1, ["ΘΕΔ"], "ΕΜΠ", 2),
  ];

  it("keeps only the courses allowed for the κατεύθυνση, in catalogue order", () => {
    expect(coursesForSpec(catalogue, "ΗΥ").map((c) => c.id)).toEqual(["a", "c"]);
  });

  it("lists every κατεύθυνση once, theoretical first", () => {
    expect(catalogueSpecs([{ specs: ["ΗΥ", "ΜΟ"] }, { specs: ["ΘΒΣ", "ΗΥ", "ΘBΣ"] }])).toEqual(["ΘΒΣ", "ΗΥ", "ΜΟ"]);
    expect(catalogueSpecs([])).toEqual([]);
  });

  it("groups consecutive courses under their category", () => {
    const groups = groupByCategory(coursesForSpec(catalogue, "ΘΕΔ"));
    expect(groups.map((g) => [g.category, g.courses.map((c) => c.id)])).toEqual([
      ["ΕΜΒ", ["a"]],
      ["ΕΜΠ", ["b"]],
    ]);
  });
});

describe("validateDeclaration", () => {
  const catalogue = [
    course("m2", 2, ["ΗΥ"]),
    course("m2b", 2, ["ΗΥ"]), // a same-named course at another length
    course("m1", 1, ["ΗΥ"]),
    course("t4", 4, ["ΘΕΔ"]),
  ];

  it("accepts both lists at exactly the limit", () => {
    expect(validateDeclaration({ catalogue, spec: "ΗΥ", main: ["m2", "m2b"], alt: ["m2b", "m2"] })).toEqual([]);
  });

  it("allows the same course in both lists", () => {
    expect(validateDeclaration({ catalogue, spec: "ΗΥ", main: ["m2", "m2b"], alt: ["m2", "m2b"] })).toEqual([]);
  });

  it("rejects a list under or over the limit", () => {
    const errors = validateDeclaration({ catalogue, spec: "ΗΥ", main: ["m2", "m1"], alt: ["m2", "m2b", "m1"] });
    expect(errors).toEqual([
      { list: "main", error: "wrongTotal", total: 3, limit: 4 },
      { list: "alt", error: "wrongTotal", total: 5, limit: 4 },
    ]);
  });

  it("rejects an empty list", () => {
    expect(validateDeclaration({ catalogue, spec: "ΗΥ", main: ["m2", "m2b"], alt: [] })).toEqual([
      { list: "alt", error: "empty" },
    ]);
  });

  it("rejects a course not allowed for the κατεύθυνση", () => {
    const errors = validateDeclaration({ catalogue, spec: "ΗΥ", main: ["t4"], alt: ["m2", "m2b"] });
    expect(errors).toContainEqual({ list: "main", error: "notAllowed" });
  });

  it("rejects an unknown course and a course repeated in one list", () => {
    expect(validateDeclaration({ catalogue, spec: "ΗΥ", main: ["nope"], alt: ["m2", "m2"] })).toEqual([
      { list: "main", error: "unknownCourse" },
      { list: "alt", error: "repeated" },
    ]);
  });
});

describe("canAdd", () => {
  it("allows a course only while the total stays within the limit", () => {
    expect(canAdd(2, 2, 4)).toBe(true);
    expect(canAdd(3, 2, 4)).toBe(false);
  });
});

describe("parseElectivesConfig / declarationState", () => {
  it("falls back to the defaults for missing or malformed settings", () => {
    expect(parseElectivesConfig(null)).toEqual(DEFAULT_ELECTIVES_CONFIG);
    expect(parseElectivesConfig("{not json")).toEqual(DEFAULT_ELECTIVES_CONFIG);
    expect(parseElectivesConfig(JSON.stringify({ open: true, deadline: "05/02/2027" })).deadline).toBeNull();
  });

  it("keeps valid limits and ignores bad ones", () => {
    const c = parseElectivesConfig(JSON.stringify({ limits: { ΘΒΣ: 6, ΗΥ: -1, default: 4 } }));
    expect(c.limits.ΘΒΣ).toBe(6);
    expect(c.limits.ΗΥ).toBeUndefined();
  });

  it("is not open until the admin opens it with a deadline", () => {
    const c = parseElectivesConfig(JSON.stringify({ open: false, deadline: "2027-02-05" }));
    expect(declarationState(c, "2027-01-10")).toBe("notOpen");
    expect(declarationState({ ...c, open: true, deadline: null }, "2027-01-10")).toBe("notOpen");
  });

  it("is open through the deadline day and closed after it", () => {
    const c = parseElectivesConfig(JSON.stringify({ open: true, deadline: "2027-02-05" }));
    expect(declarationState(c, "2027-02-05")).toBe("open");
    expect(declarationState(c, "2027-02-06")).toBe("closed");
  });
});

describe("parseElectiveCatalogue", () => {
  it("reads the four columns, accents and case ignored", () => {
    const parsed = parseElectiveCatalogue([
      { "ΜΑΘΗΜΑ": "Ρομποτική", "Κατηγορία": "ΕΞΕ", "Περίοδοι": 2, "Κατευθύνσεις": "ΗΥ, ΗΕ ΗΣ" },
      { "ΜΑΘΗΜΑ": "Πρώτες Βοήθειες", "Κατηγορία": "Μαθήματα Εμπλουτισμού", "Περίοδοι": "1", "Κατευθύνσεις": "ΘΕΔ" },
      { "ΜΑΘΗΜΑ": "", "Κατηγορία": "", "Περίοδοι": "", "Κατευθύνσεις": "" },
    ]);
    expect(parsed).toEqual({
      ok: true,
      errors: [],
      courses: [
        { name: "Ρομποτική", category: "ΕΞΕ", periods: 2, specs: ["ΗΥ", "ΗΕ", "ΗΣ"] },
        { name: "Πρώτες Βοήθειες", category: "ΕΜΠ", periods: 1, specs: ["ΘΕΔ"] },
      ],
    });
  });

  it("reports bad rows by sheet row number and leaves them out", () => {
    const parsed = parseElectiveCatalogue([
      { Μάθημα: "Α", Κατηγορία: "Άλλο", Περίοδοι: 2, Κατευθύνσεις: "ΗΥ" },
      { Μάθημα: "Β", Κατηγορία: "ΕΜΒ", Περίοδοι: "", Κατευθύνσεις: "ΗΥ" },
      { Μάθημα: "Γ", Κατηγορία: "ΕΜΒ", Περίοδοι: 2, Κατευθύνσεις: "" },
    ]);
    expect(parsed).toEqual({
      ok: true,
      courses: [],
      errors: [
        { row: 2, error: "category" },
        { row: 3, error: "periods" },
        { row: 4, error: "specs" },
      ],
    });
  });

  it("refuses an empty sheet or one missing a column", () => {
    expect(parseElectiveCatalogue([])).toEqual({ ok: false, error: "empty" });
    expect(parseElectiveCatalogue([{ Μάθημα: "Α", Περίοδοι: 2 }])).toEqual({ ok: false, error: "missingColumns" });
  });
});

describe("snapshots and counts", () => {
  const catalogue = [course("a", 2, ["ΗΥ"]), course("b", 2, ["ΗΥ"])];

  it("snapshots the chosen courses in order and reads them back", () => {
    const snap = snapshotOf(["b", "a"], catalogue);
    expect(snap.map((c) => c.courseId)).toEqual(["b", "a"]);
    expect(readSnapshot(JSON.parse(JSON.stringify(snap)))).toEqual(snap);
    expect(readSnapshot("garbage")).toEqual([]);
  });

  it("finds an earlier choice in a re-uploaded catalogue, and drops one no longer offered", () => {
    const reuploaded = [{ ...catalogue[1]!, id: "new-b" }];
    expect(currentIds(snapshotOf(["a", "b"], catalogue), reuploaded)).toEqual(["new-b"]);
  });
});

describe("export", () => {
  const catalogue = [course("a", 2, ["ΗΥ"]), course("b", 2, ["ΗΥ"])];
  const a = snapshotOf(["a"], catalogue);
  const b = snapshotOf(["b"], catalogue);

  it("lists each student once per lesson, with the list(s) it was in", () => {
    const rosters = courseRosters([
      { who: "x", main: a, alt: a },
      { who: "y", main: b, alt: a },
    ]);
    const of = (id: number) =>
      rosters.get(courseKey(catalogue[id]!))!.students.map((s) => [s.declaration.who, s.main, s.alt]);
    expect(of(0)).toEqual([["x", true, true], ["y", false, true]]);
    expect(of(1)).toEqual([["y", true, false]]);
  });

  it("keeps a lesson together when the catalogue was re-uploaded between declarations", () => {
    const later = snapshotOf(["new-a"], [{ ...catalogue[0]!, id: "new-a" }]);
    expect(courseRosters([{ main: a, alt: [] }, { main: later, alt: [] }]).size).toBe(1);
  });

  it("keeps same-named lessons of different length or category apart", () => {
    const c = { name: "Κατασκευή Μακέτας", category: "ΕΜΠ", periods: 1 };
    expect(new Set([c, { ...c, periods: 2 }, { ...c, category: "ΕΞΕ" }].map(courseKey)).size).toBe(3);
  });

  it("puts each lesson in its own column, blank past the end", () => {
    expect(lessonColumns("Επιλογή", a, 2)).toEqual({ "Επιλογή 1": "Μάθημα a (2 ώρ.)", "Επιλογή 2": "" });
  });

  it("makes sheet names Excel accepts: legal characters, 31 at most, unique", () => {
    const used = new Set<string>();
    const long = { name: "Τεχνολογία και Εργαστήριο Μηχανικής Οχημάτων", periods: 2 };
    const names = [long, long, { name: "Μπαρίστα/Μπάρμαν [4π]", periods: 4 }].map((c) => lessonSheetName(c, used));
    expect(names[2]).toBe("Μπαρίστα Μπάρμαν 4π 4ω");
    expect(new Set(names).size).toBe(3);
    for (const n of names) {
      expect(n.length).toBeLessThanOrEqual(31);
      expect(n).not.toMatch(/[:\\/?*[\]]/);
    }
  });
});

describe("who submitted", () => {
  it("names the submitter for the form, the export and the notices", () => {
    expect(submitterLabel(null)).toBeNull();
    expect(submitterLabel({ role: "STUDENT", name: "Νίκος" })).toBe("μαθητή/τρια");
    expect(submitterLabel({ role: "PARENT", name: "Μαρία Παπά" })).toBe("γονέα/κηδεμόνα (Μαρία Παπά)");
    expect(submitterLabel({ role: "PARENT", name: null })).toBe("γονέα/κηδεμόνα");
  });

  const student = { id: "sp1", userId: "stu" };
  it("tells the student and the parents, never the one who submitted", () => {
    expect(electivesRecipients({ student, parentUserIds: ["p1", "p2"], submitterId: "stu" })).toEqual([
      { userId: "p1", linkUrl: "/parent/children/sp1/electives" },
      { userId: "p2", linkUrl: "/parent/children/sp1/electives" },
    ]);
    expect(electivesRecipients({ student, parentUserIds: ["p1", "p2", "p1"], submitterId: "p1" })).toEqual([
      { userId: "stu", linkUrl: "/student/electives" },
      { userId: "p2", linkUrl: "/parent/children/sp1/electives" },
    ]);
  });
});
