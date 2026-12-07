"use server";

import * as XLSX from "xlsx";
import { revalidatePath } from "next/cache";
import { getSuperAdminAuth } from "@/server/authz";
import { writeAudit, requestMeta } from "@/server/audit";
import { db } from "@/server/db";
import { fmtDisplayDate } from "@/lib/dates";
import {
  DEFAULT_LIMITS,
  THEORETICAL_SPECS,
  parseElectiveCatalogue,
  type ElectiveLimits,
} from "@/lib/electives";
import {
  eligibleStudents,
  getElectivesConfig,
  loadCatalogue,
  notifyElectives,
  saveElectivesConfig,
} from "@/server/electives";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type ElectivesSettingsResult = { ok: true } | { ok: false; error: "badDeadline" | "badLimit" };

/** Saves the year label, deadline, delivery note and limits (the open/closed switch is separate). */
export async function saveElectivesSettings(
  _prev: ElectivesSettingsResult | null,
  formData: FormData,
): Promise<ElectivesSettingsResult> {
  const auth = await getSuperAdminAuth();
  if (!auth) return { ok: false, error: "badDeadline" };

  const deadline = String(formData.get("deadline") ?? "").trim();
  if (deadline && !ISO_DATE.test(deadline)) return { ok: false, error: "badDeadline" };

  const limits: ElectiveLimits = { ...DEFAULT_LIMITS };
  for (const key of [...THEORETICAL_SPECS, "default"]) {
    const n = Number(formData.get(`limit_${key}`));
    if (!Number.isInteger(n) || n <= 0 || n > 40) return { ok: false, error: "badLimit" };
    limits[key] = n;
  }

  const current = await getElectivesConfig();
  const next = {
    ...current,
    deadline: deadline || null,
    schoolYear: String(formData.get("schoolYear") ?? "").trim(),
    deliveryNote: String(formData.get("deliveryNote") ?? "").trim(),
    limits,
  };
  await saveElectivesConfig(next);
  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: "electives.settings",
    resource: "GlobalSetting",
    resourceId: "electives",
    details: { deadline: next.deadline, schoolYear: next.schoolYear, limits },
  });
  revalidatePath("/", "layout");
  return { ok: true };
}

export type ElectivesOpenResult =
  | { ok: true; notified: number }
  | { ok: false; error: "unauthorized" | "noDeadline" | "noCatalogue" };

/**
 * Opens or closes the declaration. Opening notifies every eligible student
 * and their parents (only on the closed → open change, never twice).
 */
export async function setElectivesOpen(open: boolean): Promise<ElectivesOpenResult> {
  const auth = await getSuperAdminAuth();
  if (!auth) return { ok: false, error: "unauthorized" };
  const [config, catalogue] = await Promise.all([getElectivesConfig(), loadCatalogue()]);
  if (open && !config.deadline) return { ok: false, error: "noDeadline" };
  if (open && catalogue.length === 0) return { ok: false, error: "noCatalogue" };

  const wasOpen = config.open;
  await saveElectivesConfig({ ...config, open });

  let notified = 0;
  if (open && !wasOpen) {
    const students = await eligibleStudents(catalogue);
    notified = await notifyElectives(
      students,
      {
        type: "ELECTIVES_OPEN",
        title: "Δήλωση επιλεγόμενων μαθημάτων",
        body: `Άνοιξε η δήλωση επιλεγόμενων μαθημάτων${config.schoolYear ? ` για το ${config.schoolYear}` : ""}. Προθεσμία: ${fmtDisplayDate(config.deadline + "T00:00:00.000Z")}.`,
      },
      auth.userId,
    );
  }
  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: open ? "electives.open" : "electives.close",
    resource: "GlobalSetting",
    resourceId: "electives",
    details: { notified },
  });
  revalidatePath("/", "layout");
  return { ok: true, notified };
}

export type ElectivesReminderResult = { ok: true; notified: number } | { ok: false; error: "unauthorized" | "notOpen" };

/** Reminds the eligible students who haven't declared yet, and their parents. */
export async function remindElectives(): Promise<ElectivesReminderResult> {
  const auth = await getSuperAdminAuth();
  if (!auth) return { ok: false, error: "unauthorized" };
  const [config, catalogue] = await Promise.all([getElectivesConfig(), loadCatalogue()]);
  if (!config.open || !config.deadline) return { ok: false, error: "notOpen" };

  const [students, declared] = await Promise.all([
    eligibleStudents(catalogue),
    db.electiveDeclaration.findMany({ select: { studentId: true } }),
  ]);
  const done = new Set(declared.map((d) => d.studentId));
  const pending = students.filter((s) => !done.has(s.id));
  const notified = await notifyElectives(
    pending,
    {
      type: "ELECTIVES_REMINDER",
      title: "Υπενθύμιση: δήλωση επιλεγόμενων μαθημάτων",
      body: `Δεν έχει υποβληθεί ακόμα η δήλωση επιλεγόμενων μαθημάτων. Προθεσμία: ${fmtDisplayDate(config.deadline + "T00:00:00.000Z")}.`,
    },
    auth.userId,
  );
  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: "electives.remind",
    resource: "GlobalSetting",
    resourceId: "electives",
    details: { students: pending.length, notified },
  });
  return { ok: true, notified };
}

export type CatalogueUploadResult =
  | { ok: true; courses: number; errors: { row: number; error: "category" | "periods" | "specs" }[] }
  | { ok: false; error: "noFile" | "empty" | "missingColumns" | "noCourses" | "unauthorized" };

/**
 * Replaces the whole catalogue with the uploaded sheet. Submitted declarations
 * keep their own snapshot, so they are unaffected. A sheet with no usable row
 * is refused rather than emptying the catalogue.
 */
export async function uploadElectiveCatalogue(
  _prev: CatalogueUploadResult | null,
  formData: FormData,
): Promise<CatalogueUploadResult> {
  const auth = await getSuperAdminAuth();
  if (!auth) return { ok: false, error: "unauthorized" };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "noFile" };

  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]!]!, { defval: "" });
  const parsed = parseElectiveCatalogue(rows);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.courses.length === 0) return { ok: false, error: "noCourses" };

  await db.$transaction([
    db.electiveCourse.deleteMany({}),
    db.electiveCourse.createMany({ data: parsed.courses.map((c, i) => ({ ...c, sortOrder: i })) }),
  ]);
  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: "electives.catalogueUpload",
    resource: "ElectiveCourse",
    details: { courses: parsed.courses.length, badRows: parsed.errors.length },
  });
  revalidatePath("/", "layout");
  return { ok: true, courses: parsed.courses.length, errors: parsed.errors };
}
