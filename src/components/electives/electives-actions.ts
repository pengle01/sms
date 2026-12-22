"use server";

import { revalidatePath } from "next/cache";
import { getActiveAuth } from "@/server/authz";
import { db } from "@/server/db";
import { writeAudit, requestMeta } from "@/server/audit";
import { logger, errInfo } from "@/server/logger";
import { asSubmitter, electivesContext, specOffered } from "@/server/electives";
import { fmtDisplayDateTime } from "@/lib/dates";
import {
  ELECTIVES_GRADE,
  electivesRecipients,
  limitFor,
  snapshotOf,
  specOfGroup,
  submitterLabel,
  totalPeriods,
  validateDeclaration,
} from "@/lib/electives";

export type SubmitElectivesResult =
  | { ok: true }
  | { ok: false; error: "notAllowed" | "notEligible" | "notOpen" | "closed" | "invalid" };

/**
 * Saves (or replaces) a first-year student's declaration — by the student, or
 * by one of their parents (`studentProfileId`). Whoever saves last sets it, and
 * the others (student, parents) are told. Everything is re-checked here: first
 * year, a κατεύθυνση the catalogue covers, the window open, and both lists
 * valid at exactly the limit.
 */
export async function submitElectives(
  studentProfileId: string | null,
  main: string[],
  alt: string[],
): Promise<SubmitElectivesResult> {
  const auth = await getActiveAuth();
  if (!auth) return { ok: false, error: "notAllowed" };

  let profileId: string | null = null;
  if (auth.role === "STUDENT") {
    profileId = (await db.studentProfile.findUnique({ where: { userId: auth.userId }, select: { id: true } }))?.id ?? null;
  } else if (auth.role === "PARENT" && studentProfileId) {
    // Their own child only — never a chaperone or another family's student.
    const link = await db.parentStudent.findFirst({
      where: { studentProfileId, parentProfile: { userId: auth.userId } },
      select: { studentProfileId: true },
    });
    profileId = link?.studentProfileId ?? null;
  }
  if (!profileId) return { ok: false, error: "notAllowed" };

  const student = await db.studentProfile.findUnique({
    where: { id: profileId },
    select: {
      id: true,
      userId: true,
      user: { select: { name: true } },
      group: { select: { name: true, grade: true } },
      parents: { select: { parentProfile: { select: { userId: true, user: { select: { isActive: true } } } } } },
    },
  });
  if (!student) return { ok: false, error: "notAllowed" };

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
    submittedById: auth.userId,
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
    details: { by: auth.role, spec, limit: limitFor(spec, config.limits), main: data.main.length, alt: data.alt.length },
  });

  // Best effort: a failed notice never undoes the declaration.
  const me = await db.user.findUnique({ where: { id: auth.userId }, select: { role: true, name: true } });
  const recipients = electivesRecipients({
    student: { id: student.id, userId: student.userId },
    parentUserIds: student.parents.filter((p) => p.parentProfile.user.isActive).map((p) => p.parentProfile.userId),
    submitterId: auth.userId,
  });
  if (recipients.length > 0) {
    const body = `${student.user?.name ?? ""}: υποβλήθηκε από ${submitterLabel(asSubmitter(me)) ?? "—"} στις ${fmtDisplayDateTime(data.submittedAt)}.`;
    try {
      await db.notification.createMany({
        data: recipients.map((r) => ({
          ...r,
          type: "ELECTIVES_SUBMITTED",
          title: "Δήλωση επιλεγόμενων: υποβλήθηκε",
          body,
          senderId: auth.userId,
        })),
      });
    } catch (err) {
      logger.error({ ...errInfo(err) }, "electives: submit notice failed");
    }
  }

  revalidatePath("/[locale]/student/electives", "page");
  revalidatePath("/[locale]/parent/children/[studentId]/electives", "page");
  return { ok: true };
}
