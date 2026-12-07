"use server";

import { revalidatePath } from "next/cache";
import { getActiveAuth } from "@/server/authz";
import { db } from "@/server/db";
import { writeAudit, requestMeta } from "@/server/audit";
import { electivesContext, specOffered } from "@/server/electives";
import {
  ELECTIVES_GRADE,
  limitFor,
  snapshotOf,
  specOfGroup,
  validateDeclaration,
  totalPeriods,
} from "@/lib/electives";

export type SubmitElectivesResult =
  | { ok: true }
  | { ok: false; error: "notStudent" | "notEligible" | "notOpen" | "closed" | "invalid" };

/**
 * Saves (or replaces) the signed-in student's declaration. Everything is
 * re-checked here: first year, a κατεύθυνση the catalogue covers, the window
 * open, and both lists valid at exactly the limit.
 */
export async function submitElectives(main: string[], alt: string[]): Promise<SubmitElectivesResult> {
  const auth = await getActiveAuth();
  if (!auth || auth.role !== "STUDENT") return { ok: false, error: "notStudent" };
  const student = await db.studentProfile.findUnique({
    where: { userId: auth.userId },
    select: { id: true, group: { select: { name: true, grade: true } } },
  });
  if (!student) return { ok: false, error: "notStudent" };

  const { config, state, catalogue } = await electivesContext();
  const spec = specOfGroup(student.group?.name);
  if (student.group?.grade !== ELECTIVES_GRADE || !specOffered(catalogue, spec)) return { ok: false, error: "notEligible" };
  if (state === "notOpen") return { ok: false, error: "notOpen" };
  if (state === "closed") return { ok: false, error: "closed" };

  const mainIds = main.map(String);
  const altIds = alt.map(String);
  if (validateDeclaration({ catalogue, spec, limits: config.limits, main: mainIds, alt: altIds }).length > 0) {
    return { ok: false, error: "invalid" };
  }

  const byId = new Map(catalogue.map((c) => [c.id, c]));
  const data = {
    spec,
    main: snapshotOf(mainIds, catalogue) as object[],
    alt: snapshotOf(altIds, catalogue) as object[],
    mainTotal: totalPeriods(mainIds, byId),
    altTotal: totalPeriods(altIds, byId),
    submittedAt: new Date(),
  };
  await db.electiveDeclaration.upsert({
    where: { studentId: student.id },
    update: data,
    create: { studentId: student.id, ...data },
  });
  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: "electives.submit",
    resource: "ElectiveDeclaration",
    resourceId: student.id,
    details: { spec, limit: limitFor(spec, config.limits), main: data.main.length, alt: data.alt.length },
  });
  revalidatePath("/[locale]/student/electives", "page");
  return { ok: true };
}
