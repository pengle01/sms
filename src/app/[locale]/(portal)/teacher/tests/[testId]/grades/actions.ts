"use server";

import { db } from "@/server/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/server/auth";
import { revalidatePath } from "next/cache";
import { utcMidnight } from "@/lib/dates";
import { isValidGradeValue, normalizeTestRemark, TEST_REMARK_MAX } from "@/lib/grades";

export type SaveGradesResult = { success: true } | { success: false; message: string };

export async function saveTestGrades(
  testId: string,
  grades: { studentId: string; value: string; notes?: string }[]
): Promise<SaveGradesResult> {
  const session = await getServerSession(authOptions);
  if (!session) return { success: false, message: "Unauthenticated" };

  const staff = await db.staffProfile.findUnique({ where: { userId: session.user.id } });
  if (!staff) return { success: false, message: "No staff profile" };

  const test = await db.testSchedule.findUnique({ where: { id: testId } });
  if (!test) return { success: false, message: "Test not found" };
  if (test.staffId !== staff.id) return { success: false, message: "Not authorized" };

  // No grading before the test has taken place.
  if (test.date > utcMidnight()) {
    return { success: false, message: "Η βαθμολόγηση είναι διαθέσιμη από την ημέρα του διαγωνίσματος." };
  }

  // Validate every row before writing any, so one bad entry can't leave the
  // sheet half-saved.
  const rows: { studentId: string; value: number | null; notes: string | null }[] = [];
  for (const g of grades) {
    const rawValue = g.value.trim();
    const parsed = rawValue === "" ? null : parseFloat(rawValue);
    if (parsed !== null && !isValidGradeValue(parsed)) {
      return { success: false, message: `Invalid grade value: ${rawValue}` };
    }
    const remark = normalizeTestRemark(g.notes);
    if (!remark.ok) {
      return { success: false, message: `Οι παρατηρήσεις ξεπερνούν τους ${TEST_REMARK_MAX} χαρακτήρες.` };
    }
    rows.push({ studentId: g.studentId, value: parsed, notes: remark.notes });
  }

  for (const r of rows) {
    await db.testGrade.upsert({
      where: { testScheduleId_studentId: { testScheduleId: testId, studentId: r.studentId } },
      update: { value: r.value, notes: r.notes },
      create: { testScheduleId: testId, studentId: r.studentId, value: r.value, notes: r.notes },
    });
  }

  revalidatePath("/[locale]/teacher/tests/[testId]/grades", "page");
  return { success: true };
}
