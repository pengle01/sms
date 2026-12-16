import { describe, it, expect } from "vitest";
import {
  normRegistry,
  missingStudents,
  parentsLeftWithoutActiveChild,
  reactivatedByImport,
  looksPartial,
  phoneCell,
  studentPhoneColumn,
} from "@/lib/studentImportSync";

describe("normRegistry", () => {
  it("normalises numbers, text and spaces", () => {
    expect(normRegistry(1234)).toBe("1234");
    expect(normRegistry(" 1234 ")).toBe("1234");
    expect(normRegistry(null)).toBe("");
    expect(normRegistry(undefined)).toBe("");
  });
});

describe("missingStudents", () => {
  const active = [
    { profileId: "a", registry: "100" },
    { profileId: "b", registry: "200" },
    { profileId: "c", registry: " 300 " },
  ];

  it("returns active students absent from the file", () => {
    expect(missingStudents(active, new Set(["100", "300"])).map((s) => s.profileId)).toEqual(["b"]);
  });

  it("matches registry numbers regardless of stray spaces", () => {
    expect(missingStudents(active, new Set(["100", "200", "300"]))).toEqual([]);
  });

  it("an empty file removes nobody", () => {
    expect(missingStudents(active, new Set())).toEqual([]);
  });
});

describe("parentsLeftWithoutActiveChild", () => {
  it("deactivates a parent whose only child is removed", () => {
    const parents = [{ parentUserId: "p1", parentActive: true, children: [{ profileId: "a", active: true }] }];
    expect(parentsLeftWithoutActiveChild(parents, new Set(["a"]))).toEqual(["p1"]);
  });

  it("keeps a parent with another active child", () => {
    const parents = [{
      parentUserId: "p1", parentActive: true,
      children: [{ profileId: "a", active: true }, { profileId: "b", active: true }],
    }];
    expect(parentsLeftWithoutActiveChild(parents, new Set(["a"]))).toEqual([]);
  });

  it("deactivates a parent whose other children are already inactive", () => {
    const parents = [{
      parentUserId: "p1", parentActive: true,
      children: [{ profileId: "a", active: true }, { profileId: "b", active: false }],
    }];
    expect(parentsLeftWithoutActiveChild(parents, new Set(["a"]))).toEqual(["p1"]);
  });

  it("leaves parents untouched when none of their children is removed, or they are already inactive", () => {
    const parents = [
      { parentUserId: "p1", parentActive: true, children: [{ profileId: "b", active: false }] },
      { parentUserId: "p2", parentActive: false, children: [{ profileId: "a", active: true }] },
    ];
    expect(parentsLeftWithoutActiveChild(parents, new Set(["a"]))).toEqual([]);
  });
});

describe("reactivatedByImport", () => {
  it("brings back only accounts the import switched off", () => {
    expect(reactivatedByImport({ active: false, deactivatedByImport: new Date() })).toBe(true);
    expect(reactivatedByImport({ active: false, deactivatedByImport: null })).toBe(false);
    expect(reactivatedByImport({ active: true, deactivatedByImport: null })).toBe(false);
  });
});

describe("looksPartial", () => {
  it("warns when the file holds less than half the active students", () => {
    expect(looksPartial(72, 980)).toBe(true);
    expect(looksPartial(950, 980)).toBe(false);
    expect(looksPartial(10, 0)).toBe(false);
  });
});

describe("the student's own phone in the file", () => {
  const file = ["Μητρώο", "Τηλέφωνο (1)", "Κινητό (2) - Πατέρα", "Κινητό (3) - Μητέρας", "τηλέφωνο SMS", "e-Mail (1) - Μαθητή"];

  it("finds its column, however it is written", () => {
    for (const h of ["Κινητό (1) - Μαθητή", "ΚΙΝΗΤΟ  ΜΑΘΗΤΗ", "Τηλέφωνο Μαθητή/τριας", "Κινητό (1)"]) {
      expect(studentPhoneColumn([...file, h])).toBe(h);
    }
    expect(studentPhoneColumn(["Τηλέφωνο Μαθητή", "Κινητό Μαθητή"])).toBe("Κινητό Μαθητή");
  });

  it("never takes the home landline, a parent's phone or the SMS number", () => {
    expect(studentPhoneColumn(file)).toBeNull();
    expect(studentPhoneColumn(["Τηλέφωνο SMS μαθητή", "Κινητό γονέα μαθητή"])).toBeNull();
  });

  it("keeps a usable number and ignores the rest", () => {
    expect(phoneCell(99123456)).toBe("99123456");
    expect(phoneCell(" +357 99 123456 ")).toBe("+357 99 123456");
    for (const v of ["", "-", 0, null, undefined, "δεν έχει"]) expect(phoneCell(v)).toBeNull();
  });
});
