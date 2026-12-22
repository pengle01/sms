// «Δήλωση επιλεγόμενων μαθημάτων» — DB side. Rules live in src/lib/electives.ts.

import { db } from "@/server/db";
import { getActiveAuth } from "@/server/authz";
import { logger, errInfo } from "@/server/logger";
import { localDateStr } from "@/lib/dates";
import {
  ELECTIVES_GRADE,
  ELECTIVES_KEY,
  courseAllowed,
  declarationState,
  isTheoretical,
  limitFor,
  parseElectivesConfig,
  readSnapshot,
  specOfGroup,
  type ChosenCourse,
  type Submitter,
  type DeclarationState,
  type ElectiveCourseLite,
  type ElectivesConfig,
} from "@/lib/electives";

export async function getElectivesConfig(): Promise<ElectivesConfig> {
  const row = await db.globalSetting.findUnique({ where: { key: ELECTIVES_KEY } });
  return parseElectivesConfig(row?.value);
}

export async function saveElectivesConfig(config: ElectivesConfig): Promise<void> {
  const value = JSON.stringify(config);
  await db.globalSetting.upsert({
    where: { key: ELECTIVES_KEY },
    update: { value },
    create: { key: ELECTIVES_KEY, value },
  });
}

export async function loadCatalogue(): Promise<ElectiveCourseLite[]> {
  return db.electiveCourse.findMany({
    select: { id: true, name: true, category: true, periods: true, specs: true, sortOrder: true },
    orderBy: { sortOrder: "asc" },
  });
}

/** Whether any course in the catalogue is offered to this κατεύθυνση. */
export function specOffered(catalogue: ElectiveCourseLite[], spec: string | null): spec is string {
  return !!spec && catalogue.some((c) => courseAllowed(c, spec));
}

export interface ElectivesContext {
  config: ElectivesConfig;
  state: DeclarationState;
  catalogue: ElectiveCourseLite[];
}

export async function electivesContext(): Promise<ElectivesContext> {
  const [config, catalogue] = await Promise.all([getElectivesConfig(), loadCatalogue()]);
  return { config, state: declarationState(config, localDateStr()), catalogue };
}

/** Active first-year students whose κατεύθυνση the catalogue covers. */
export async function eligibleStudents(catalogue: ElectiveCourseLite[]) {
  const rows = await db.studentProfile.findMany({
    where: { user: { isActive: true }, group: { grade: ELECTIVES_GRADE } },
    select: {
      id: true,
      studentId: true,
      userId: true,
      user: { select: { name: true } },
      group: { select: { name: true } },
      parents: { select: { parentProfile: { select: { userId: true, user: { select: { isActive: true } } } } } },
    },
    orderBy: [{ group: { name: "asc" } }, { user: { name: "asc" } }],
  });
  return rows.flatMap((r) => {
    const spec = specOfGroup(r.group?.name);
    return specOffered(catalogue, spec) ? [{ ...r, spec }] : [];
  });
}

/**
 * The student's own elective page is reachable (nav item) when they are an
 * eligible first-year student and the declaration is open — or they already
 * submitted (so they can still see and print it).
 */
export async function studentElectivesAccess(userId: string): Promise<boolean> {
  const student = await db.studentProfile.findUnique({
    where: { userId },
    select: { group: { select: { name: true, grade: true } }, electiveDeclaration: { select: { id: true } } },
  });
  if (!student) return false;
  if (student.electiveDeclaration) return true;
  if (student.group?.grade !== ELECTIVES_GRADE) return false;
  const { state, catalogue } = await electivesContext();
  return state !== "notOpen" && specOffered(catalogue, specOfGroup(student.group.name));
}

/**
 * Notifies the given students and their parents. Best-effort: a failure is
 * logged and never breaks the admin action that triggered it.
 */
export async function notifyElectives(
  students: { id: string; userId: string; parents: { parentProfile: { userId: string; user: { isActive: boolean } } }[] }[],
  message: { type: string; title: string; body: string },
  senderId: string,
): Promise<number> {
  const data = students.flatMap((s) => [
    { userId: s.userId, linkUrl: "/student/electives", ...message, senderId },
    ...s.parents
      .filter((p) => p.parentProfile.user.isActive)
      .map((p) => ({ userId: p.parentProfile.userId, linkUrl: `/parent/children/${s.id}/electives`, ...message, senderId })),
  ]);
  if (data.length === 0) return 0;
  try {
    await db.notification.createMany({ data });
    return data.length;
  } catch (err) {
    logger.error({ ...errInfo(err) }, "electives: notify failed");
    return 0;
  }
}

export interface StudentElectives extends ElectivesContext {
  student: { id: string; name: string; registry: string; group: string };
  spec: string | null;
  /** Θ.Κ. / Π.Κ. */
  specGroup: string;
  eligible: boolean;
  limit: number;
  declaration: {
    main: ChosenCourse[];
    alt: ChosenCourse[];
    submittedAt: Date;
    spec: string;
    /** Who saved this version; null before parents could submit. */
    submittedBy: Submitter | null;
  } | null;
}

export function asSubmitter(u: { role: string; name: string | null } | null): Submitter | null {
  return u && (u.role === "STUDENT" || u.role === "PARENT") ? { role: u.role, name: u.name } : null;
}

/** Everything a student's (or their parent's) elective page needs. Null for an unknown student. */
export async function loadStudentElectives(studentProfileId: string): Promise<StudentElectives | null> {
  const [student, ctx] = await Promise.all([
    db.studentProfile.findUnique({
      where: { id: studentProfileId },
      select: {
        id: true,
        studentId: true,
        user: { select: { name: true } },
        group: { select: { name: true, grade: true } },
        electiveDeclaration: {
          select: {
            spec: true,
            main: true,
            alt: true,
            submittedAt: true,
            submittedBy: { select: { role: true, name: true } },
          },
        },
      },
    }),
    electivesContext(),
  ]);
  if (!student) return null;
  const d = student.electiveDeclaration;
  // A submitted declaration keeps the κατεύθυνση it was made under.
  const spec = d?.spec ?? specOfGroup(student.group?.name);
  return {
    ...ctx,
    student: {
      id: student.id,
      name: student.user?.name ?? "",
      registry: student.studentId,
      group: student.group?.name ?? "",
    },
    spec,
    specGroup: spec && isTheoretical(spec) ? "Θ.Κ." : "Π.Κ.",
    eligible: student.group?.grade === ELECTIVES_GRADE && specOffered(ctx.catalogue, spec),
    limit: spec ? limitFor(spec, ctx.config.limits) : 0,
    declaration: d
      ? {
          spec: d.spec,
          main: readSnapshot(d.main),
          alt: readSnapshot(d.alt),
          submittedAt: d.submittedAt,
          submittedBy: asSubmitter(d.submittedBy),
        }
      : null,
  };
}

/** Which of these students' elective pages a parent can open (same rule as the student's nav item). */
export async function electivesVisibleFor(studentIds: string[]): Promise<Set<string>> {
  if (studentIds.length === 0) return new Set();
  const [rows, ctx] = await Promise.all([
    db.studentProfile.findMany({
      where: { id: { in: studentIds } },
      select: { id: true, group: { select: { name: true, grade: true } }, electiveDeclaration: { select: { id: true } } },
    }),
    electivesContext(),
  ]);
  return new Set(
    rows
      .filter(
        (r) =>
          !!r.electiveDeclaration ||
          (ctx.state !== "notOpen" && r.group?.grade === ELECTIVES_GRADE && specOffered(ctx.catalogue, specOfGroup(r.group.name))),
      )
      .map((r) => r.id),
  );
}

// ─── Demonstration ────────────────────────────────────────────────────────────

/** Who may run «Επίδειξη»: the admin and the student counselors. */
export async function electivesDemoAccess(): Promise<"admin" | "counselor" | null> {
  const auth = await getActiveAuth();
  if (auth?.role === "STUDENT_COUNSELOR") return "counselor";
  return auth?.roles.includes("SUPER_ADMIN") ? "admin" : null;
}

/** A sample student of this κατεύθυνση, as if the declaration were open. Never stored. */
export function demoElectives(ctx: ElectivesContext, spec: string): StudentElectives {
  return {
    ...ctx,
    state: "open",
    student: { id: "demo", name: "Μαθητής/τρια Επίδειξης", registry: "00000", group: `${spec}1` },
    spec,
    specGroup: isTheoretical(spec) ? "Θ.Κ." : "Π.Κ.",
    eligible: true,
    limit: limitFor(spec, ctx.config.limits),
    declaration: null,
  };
}
