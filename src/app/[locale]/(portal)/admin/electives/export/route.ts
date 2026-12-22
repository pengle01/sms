import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { db } from "@/server/db";
import { getSuperAdminAuth } from "@/server/authz";
import { writeAudit, requestMeta } from "@/server/audit";
import { asSubmitter, eligibleStudents, getElectivesConfig, loadCatalogue } from "@/server/electives";
import { submitterLabel, chosenLabel, courseKey, courseRosters, lessonColumns, lessonSheetName, readSnapshot } from "@/lib/electives";

// The declarations as an .xlsx: one row per declaration (a column per lesson),
// the counts per lesson, the eligible students with none, and then a sheet per
// chosen lesson with its students (for forming next year's groups).
export async function GET() {
  const auth = await getSuperAdminAuth();
  if (!auth) return new NextResponse("Forbidden", { status: 403 });

  const [config, catalogue, rows] = await Promise.all([
    getElectivesConfig(),
    loadCatalogue(),
    db.electiveDeclaration.findMany({
      select: {
        spec: true,
        main: true,
        alt: true,
        mainTotal: true,
        altTotal: true,
        submittedAt: true,
        submittedBy: { select: { role: true, name: true } },
        studentId: true,
        student: { select: { studentId: true, user: { select: { name: true } }, group: { select: { name: true } } } },
      },
    }),
  ]);
  const declarations = rows
    .map((r) => ({ ...r, main: readSnapshot(r.main), alt: readSnapshot(r.alt) }))
    .sort((a, b) =>
      (a.student.group?.name ?? "").localeCompare(b.student.group?.name ?? "", "el") ||
      (a.student.user?.name ?? "").localeCompare(b.student.user?.name ?? "", "el"),
    );

  const when = (d: Date) =>
    d.toLocaleString("el-GR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Nicosia" });

  const mainCols = Math.max(1, ...declarations.map((d) => d.main.length));
  const altCols = Math.max(1, ...declarations.map((d) => d.alt.length));
  const sheet1 = declarations.map((d) => ({
    "Ημερομηνία υποβολής": when(d.submittedAt),
    "Υποβολή από": submitterLabel(asSubmitter(d.submittedBy)) ?? "",
    "Αρ. Μητρώου": d.student.studentId,
    "Ονοματεπώνυμο": d.student.user?.name ?? "",
    "Τμήμα": d.student.group?.name ?? "",
    "Κατεύθυνση": d.spec,
    ...lessonColumns("Επιλογή", d.main, mainCols),
    "Σύνολο ωρών επιλογής": d.mainTotal,
    ...lessonColumns("Εναλλακτική", d.alt, altCols),
    "Σύνολο ωρών εναλλακτικής": d.altTotal,
  }));

  // Catalogue lessons first (in catalogue order), then any lesson that was
  // declared but has since left the catalogue.
  const rosters = courseRosters(declarations);
  const inCatalogue = new Set(catalogue.map(courseKey));
  const lessons = [
    ...catalogue.map((c) => ({ ...c, gone: false })),
    ...[...rosters].filter(([key]) => !inCatalogue.has(key)).map(([, r]) => ({ ...r.course, specs: [] as string[], gone: true })),
  ];
  const sheet2 = lessons.map((c) => {
    const chosenBy = rosters.get(courseKey(c))?.students ?? [];
    return {
      "Μάθημα": c.gone ? `${c.name} (εκτός καταλόγου)` : c.name,
      "Κατηγορία": c.category,
      "Περίοδοι": c.periods,
      "Κατευθύνσεις": c.specs.join(", "),
      "Επιλογή": chosenBy.filter((s) => s.main).length,
      "Εναλλακτική": chosenBy.filter((s) => s.alt).length,
    };
  });

  const declared = new Set(rows.map((r) => r.studentId));
  const sheet3 = (await eligibleStudents(catalogue))
    .filter((s) => !declared.has(s.id))
    .map((s) => ({
      "Αρ. Μητρώου": s.studentId,
      "Ονοματεπώνυμο": s.user?.name ?? "",
      "Τμήμα": s.group?.name ?? "",
      "Κατεύθυνση": s.spec,
    }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet1), "Δηλώσεις");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet2), "Ανά μάθημα");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet3), "Χωρίς δήλωση");

  // A sheet per chosen lesson. Sheet names are cut to Excel's 31 characters, so
  // the first row carries the full title.
  const used = new Set(wb.SheetNames.map((n) => n.toLowerCase()));
  for (const c of lessons) {
    const roster = rosters.get(courseKey(c));
    if (!roster) continue;
    const ws = XLSX.utils.aoa_to_sheet([
      [`${chosenLabel(c)} · ${c.category}`],
      ["Αρ. Μητρώου", "Ονοματεπώνυμο", "Τμήμα", "Λίστα"],
      ...roster.students.map(({ declaration: d, main, alt }) => [
        d.student.studentId,
        d.student.user?.name ?? "",
        d.student.group?.name ?? "",
        main && alt ? "Επιλογή και Εναλλακτική" : main ? "Επιλογή" : "Εναλλακτική",
      ]),
    ]);
    ws["!cols"] = [{ wch: 13 }, { wch: 36 }, { wch: 10 }, { wch: 25 }];
    XLSX.utils.book_append_sheet(wb, ws, lessonSheetName(c, used));
  }
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: "electives.export",
    resource: "ElectiveDeclaration",
    details: { declarations: sheet1.length, missing: sheet3.length },
  });

  const name = `dilwseis_epilegomenwn${config.schoolYear ? `_${config.schoolYear}` : ""}.xlsx`;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
