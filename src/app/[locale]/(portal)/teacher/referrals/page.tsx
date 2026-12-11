import { db } from "@/server/db";
import { staffDisplayName } from "@/lib/staffName";
import { getServerSession } from "next-auth";
import { authOptions } from "@/server/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertTriangle, Pencil, Plus, Printer } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { fmtDisplayDate } from "@/lib/dates";
import { canViewCounselorNotes, canViewAllReferrals } from "@/lib/rbac";
import { getPeriodsPerDay, DEFAULT_PERIODS_PER_DAY } from "@/lib/schoolConfig";
import { ResolveReferralDialog } from "./ResolveReferralDialog";
import { DeleteReferralButton } from "./DeleteReferralButton";
import { ReferralStatusBadge, ReferralGroupSignals, referralBorderClass, referralLeftAccentClass } from "@/components/referrals/ReferralStatusBadge";
import { StudentInfoDialog } from "@/components/referrals/StudentInfoDialog";
import { StudentsDropdown } from "@/components/referrals/StudentsDropdown";
import { ResponsibleHeadteachers } from "@/components/referrals/ResponsibleHeadteachers";
import { ReferralInfo } from "@/components/referrals/ReferralInfo";
import { ReferralTabs } from "@/components/referrals/ReferralTabs";
import { canDeleteReferral, canEditDraft, overallStatus, editRequestState, isLockedStudent } from "@/lib/referralStatus";
import { referralRecommendations, recommendationsLabel, resolutionSummary, expulsionDayLabel } from "@/lib/referralLabels";
import { parseReferralSearchTab, referralSearchWhere } from "@/lib/referralSearch";
import { UnlockResolutionDialog } from "./UnlockResolutionDialog";
import { CompactReferralTable, ReferralViewToggle } from "@/components/referrals/CompactReferrals";
import type { Role } from "@/generated/prisma/client";
import { getActiveAuth } from "@/server/authz";
import { loadReferralViewer } from "@/server/referralViewer";
import {
  canResolve as canResolveStudent,
  canEscalate,
  canCarryOut,
  canRequestReturn,
  nextLevel,
  expulsionLimitFor,
  EXPULSION_MAX_DAYS,
  LEVEL_LABEL,
  ESCALATE_TO_LABEL,
} from "@/lib/referralLevels";
import { EscalateReferralDialog } from "./EscalateReferralDialog";
import { DecideExpulsionDialog } from "./DecideExpulsionDialog";
import { RequestEditDialog } from "./RequestEditDialog";
import { ReturnReferralDialog } from "./ReturnReferralDialog";

// Include shape — same as in router
const referralInclude = {
  filer: { include: { user: { select: { name: true } } } },
  students: {
    include: {
      student: { include: { user: { select: { name: true } } } },
      // The homegroup's Β.Δ. resolves this student — shown as «Υπεύθυνος/η Β.Δ.».
      group: { select: { name: true, homeroomHeadteacher: { select: { scheduleName: true, user: { select: { name: true } } } } } },
      resolution: {
        include: {
          expulsionDays: { orderBy: { date: "asc" as const } },
          resolvedBy: { select: { name: true } },
          carriedOutBy: { select: { name: true } },
        },
      },
      unlockRequests: { where: { status: "PENDING" as const }, select: { id: true } },
      // Referred up a level: by whom, why (src/lib/referralLevels.ts)
      escalations: {
        select: { id: true, toLevel: true, reason: true, createdAt: true, returnedAt: true, escalatedBy: { select: { name: true } } },
        orderBy: { createdAt: "asc" as const },
      },
      // The headmaster's pending request to send it back (admin decides)
      returnRequests: { where: { status: "PENDING" as const }, select: { id: true } },
    },
    orderBy: { student: { user: { name: "asc" as const } } },
  },
  // The filer's requests to edit it once filed (approval returns it to drafts)
  editRequests: { select: { status: true } },
} as const;

export default async function TeacherReferralsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string; group?: string; page?: string; stype?: string; q?: string; view?: string }>;
}) {
  const { locale } = await params;
  const session = await getServerSession(authOptions);
  const tr = await getTranslations("referrals");
  if (!session) redirect(`/${locale}/login/staff`);

  const role = session.user.role as Role;
  const userId = session.user.id;

  const sp = await searchParams;
  const statusFilter = sp.status;
  const groupFilter = sp.group;
  const page = Math.max(1, parseInt(sp.page ?? "1"));
  // «Συμπαγής»: one line per referral — student(s), filer, title.
  const compact = sp.view === "compact";
  const limit = 25;
  // Search by referral no. / student name / student ID / filing teacher
  const searchTab = parseReferralSearchTab(sp.stype);
  const searchQuery = (sp.q ?? "").trim();
  const searchWhere = referralSearchWhere(searchTab, searchQuery);

  const staff = await db.staffProfile.findUnique({
    where: { userId },
    include: { homeroomHeadGroups: { select: { id: true, name: true } } },
  });
  if (!staff) redirect(`/${locale}/teacher/dashboard`);

  // Who decides what (homegroup headteacher → headmaster → «Πειθαρχικό Συμβούλιο»)
  const auth = await getActiveAuth();
  const viewer = (await loadReferralViewer(userId, auth?.roles ?? [role]))!;
  const isHeadmaster = viewer.roles.includes("HEADMASTER");
  const isCouncil = viewer.isCouncil;

  const isManagement = ["HEADMASTER", "HEADTEACHER_A"].includes(role);
  const isHeadteacherB = role === "HEADTEACHER_B";
  const showCounselorNotes = canViewCounselorNotes(role);
  const canViewStudentInfo = canViewAllReferrals(role);
  const headGroupIds = staff.homeroomHeadGroups.map((g) => g.id);

  const periodsConfig = { ...DEFAULT_PERIODS_PER_DAY, ...(await getPeriodsPerDay()) };

  // Translate a status filter value into a Prisma where-fragment (derived state)
  const statusWhere = (value?: string) => {
    if (value === "PENDING") return { isDraft: false, students: { some: { status: "PENDING" as const } } };
    if (value === "RESOLVED") return { isDraft: false, students: { every: { status: "RESOLVED" as const }, some: {} } };
    if (value === "DRAFT") return { isDraft: true };
    return {};
  };

  // Search applies to every list seen by headteachers/management.
  const canSearch = isManagement || isHeadteacherB || isHeadmaster || isCouncil;
  const searchAnd = canSearch && searchWhere ? { AND: [searchWhere] } : {};

  // My filed referrals (all roles, all states incl. drafts)
  const myWhere = { filerId: staff.id, ...statusWhere(statusFilter), ...searchAnd };
  const [myTotal, myReferrals] = await Promise.all([
    db.referral.count({ where: myWhere }),
    db.referral.findMany({
      where: myWhere,
      include: referralInclude,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: (page - 1) * limit,
    }),
  ]);

  // Homegroup referrals with a pending student in my group (HEADTEACHER_B only)
  const groupReferrals =
    isHeadteacherB && headGroupIds.length > 0
      ? await db.referral.findMany({
          where: {
            isDraft: false,
            students: { some: { groupId: { in: headGroupIds }, status: "PENDING", level: "HOMEGROUP" } },
            // NOTE: do NOT exclude referrals this headteacher filed — a headteacher
            // can file against a student in their own homegroup, and that referral
            // must still surface here so they can resolve it (the "my filed" tab
            // has no resolve action). It may appear in both tabs; that's expected.
            ...searchAnd,
          },
          include: referralInclude,
          orderBy: { createdAt: "asc" },
        })
      : [];

  // History: homegroup referrals where my group's students are all resolved (HEADTEACHER_B only)
  const groupHistory =
    isHeadteacherB && headGroupIds.length > 0
      ? await db.referral.findMany({
          where: {
            isDraft: false,
            // Decided — by me, or by a level above after I referred the student up.
            students: {
              some: { groupId: { in: headGroupIds }, OR: [{ status: "RESOLVED" }, { level: { not: "HOMEGROUP" } }] },
            },
            // Exclude referrals still waiting for me in my group. Self-filed
            // referrals are intentionally NOT excluded (see groupReferrals above).
            NOT: { students: { some: { groupId: { in: headGroupIds }, status: "PENDING", level: "HOMEGROUP" } } },
            ...searchAnd,
          },
          include: referralInclude,
          orderBy: { createdAt: "desc" },
          take: 100,
        })
      : [];

  // Referred up to me: the headmaster's / the council headteacher's queue and history.
  // History: every referral with a student once referred to this level (the
  // student returns to the homegroup headteacher once the measure is chosen).
  const levelQueue = async (level: "HEADMASTER" | "COUNCIL") =>
    Promise.all([
      db.referral.findMany({
        where: { isDraft: false, students: { some: { status: "PENDING", level } }, ...searchAnd },
        include: referralInclude,
        orderBy: { createdAt: "asc" },
      }),
      db.referral.findMany({
        where: {
          isDraft: false,
          students: { some: { escalations: { some: { toLevel: level } } } },
          NOT: { students: { some: { status: "PENDING", level } } },
          ...searchAnd,
        },
        include: referralInclude,
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);
  const [headmasterQueue, headmasterHistory] = isHeadmaster ? await levelQueue("HEADMASTER") : [[], []];
  const [councilQueue, councilHistory] = isCouncil ? await levelQueue("COUNCIL") : [[], []];

  // Management: all submitted referrals with filters
  const allWhere = {
    isDraft: false,
    ...searchAnd,
    ...statusWhere(statusFilter && statusFilter !== "ALL" ? statusFilter : undefined),
    ...(groupFilter ? { students: { some: { groupId: groupFilter } } } : {}),
  };
  const groups = isManagement
    ? await db.group.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } })
    : [];
  const [allTotal, allReferrals] = isManagement
    ? await Promise.all([
        db.referral.count({ where: allWhere }),
        db.referral.findMany({
          where: allWhere,
          include: referralInclude,
          orderBy: { createdAt: "desc" },
          take: limit,
          skip: (page - 1) * limit,
        }),
      ])
    : [0, []];

  const buildHref = (overrides: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = {
      status: statusFilter, group: groupFilter, stype: searchQuery ? searchTab : undefined, q: searchQuery || undefined,
      view: compact ? "compact" : undefined, ...overrides,
    };
    for (const [k, v] of Object.entries(merged)) if (v && v !== "ALL") p.set(k, v);
    const qs = p.toString();
    return qs ? `?${qs}` : "?";
  };

  type Referral = (typeof myReferrals)[number];

  // A number in the compact view opens that referral in the full view (by search).
  const numberHref = canSearch
    ? (n: number) => buildHref({ view: undefined, stype: "number", q: String(n), page: undefined, status: undefined, group: undefined })
    : undefined;

  // Render one referral as a table row — students shown inline
  const ReferralRow = ({
    r,
    showFiler,
    resolverGroupIds,
  }: {
    r: Referral;
    showFiler: boolean;
    resolverGroupIds?: string[]; // if set, only show/resolve students from these groups
  }) => {
    const status = overallStatus(r);
    const students = resolverGroupIds
      ? r.students.filter((rs) => rs.groupId && resolverGroupIds.includes(rs.groupId))
      : r.students;

    const pendingNames = students
      .filter((rs) => rs.status === "PENDING")
      .map((rs) => rs.student.user?.name ?? "")
      .filter(Boolean);

    // Only the corresponding homegroup headteacher resolves (via the examine
    // tab, where resolverGroupIds is set) — management only views.
    const canResolve =
      resolverGroupIds !== undefined && students.some((rs) => rs.status === "PENDING");

    return (
      <tr className={`hover:bg-slate-50 align-top ${referralLeftAccentClass(r)}`}>
        <td className="px-4 py-3 text-sm font-semibold text-slate-700 whitespace-nowrap">#{r.number}</td>
        <td className="px-4 py-3 text-slate-500 text-sm whitespace-nowrap">{fmtDisplayDate(r.date)}</td>
        {showFiler && (
          <td className="px-4 py-3 text-sm text-slate-600">{staffDisplayName(r.filer)}</td>
        )}
        <td className="px-4 py-3 text-sm text-slate-700 max-w-xs">
          <ReferralInfo referral={r} />
        </td>
        {/* Students column — single inline, multiple in a dropdown */}
        <td className="px-4 py-3 text-sm min-w-[160px]">
          <StudentsDropdown
            canViewInfo={canViewStudentInfo}
            students={students.map((rs) => ({
              referralStudentId: rs.id,
              studentId: rs.studentId,
              name: rs.student.user?.name ?? "—",
              group: rs.group?.name ?? null,
              status: rs.status,
              actionLabel:
                rs.status === "RESOLVED" && rs.resolution
                  ? resolutionSummary(rs.resolution)
                  : null,
              actionDetails: rs.resolution?.actionDetails ?? null,
              referralId: r.id,
            }))}
          />
        </td>
        <td className="px-4 py-3 text-sm">
          <ResponsibleHeadteachers
            students={students.map((rs) => ({
              status: rs.status,
              // Referred up: the level that decides now, not the homegroup's Β.Δ.
              headteacher:
                rs.level !== "HOMEGROUP"
                  ? LEVEL_LABEL[rs.level]
                  : rs.group?.homeroomHeadteacher
                    ? staffDisplayName(rs.group.homeroomHeadteacher)
                    : null,
            }))}
          />
        </td>
        <td className="px-4 py-3 text-sm">
          <ReferralStatusBadge referral={r} />
          <ReferralGroupSignals referral={r} className="mt-1.5" />
        </td>
        <td className="px-4 py-3 text-sm">
          {/* The filer may remove their own referral until a headteacher opens
              it — a draft outright, a filed one as a withdrawal. */}
          {/* A draft: open it again to finish, then save or file it. */}
          {canEditDraft(r, staff.id) && (
            <Link
              href={`/${locale}/teacher/referrals/${r.id}/edit`}
              className="mr-3 inline-flex items-center gap-1 text-xs text-emerald-600 hover:text-emerald-800 font-medium"
            >
              <Pencil className="w-3.5 h-3.5" />
              {tr("editDraftButton")}
            </Link>
          )}
          {(() => {
            const lockable = r.students.map((rs) => ({
              status: rs.status,
              level: rs.level,
              hasResolution: !!rs.resolution,
              escalationCount: rs.escalations.filter((e) => !e.returnedAt).length,
            }));
            return (
              canDeleteReferral({ ...r, students: lockable }, staff.id) && (
                <DeleteReferralButton
                  referralId={r.id}
                  number={r.number}
                  isDraft={r.isDraft}
                  hasDecisions={lockable.some(isLockedStudent)}
                />
              )
            );
          })()}
          {/* A filed referral: ask the admin to return it to the drafts to edit */}
          {editRequestState(r, staff.id, r.editRequests) !== "none" && (
            <div className="mt-1.5">
              <RequestEditDialog
                referralId={r.id}
                number={r.number}
                pending={editRequestState(r, staff.id, r.editRequests) === "pending"}
              />
            </div>
          )}
          {canResolve && (
            <ResolveReferralDialog
              referralId={r.id}
              studentNames={pendingNames}
              recommendations={referralRecommendations(r)}
              canViewCounselorNotes={showCounselorNotes}
              locale={locale}
              periodsConfig={periodsConfig}
            />
          )}
          {status === "RESOLVED" && !canResolve && (
            <span className="text-xs text-slate-400">
              {students[0]?.resolution ? resolutionSummary(students[0].resolution) : "Επιλύθηκε"}
            </span>
          )}
          {/* Headteachers print the decision and the parent letter from here;
              management also prints a referral still awaiting a decision */}
          {(isManagement || isHeadteacherB) && (
            <div className="mt-1.5">
              <PrintLinks r={r} />
            </div>
          )}
          {/* Ask to unlock resolutions this user made (admin approval needed) */}
          {students
            .filter((rs) => rs.resolution && rs.resolution.resolvedById === userId)
            .map((rs) => (
              <div key={rs.id} className="mt-1.5">
                <UnlockResolutionDialog
                  resolutionId={rs.resolution!.id}
                  studentName={rs.student.user?.name ?? "—"}
                  currentSummary={resolutionSummary(rs.resolution!)}
                  hasPendingUnlock={rs.unlockRequests.length > 0}
                />
              </div>
            ))}
        </td>
      </tr>
    );
  };

  // The two documents of a resolved referral: the decision and the parent letter.
  // With no decision yet, management (headmaster, Β.Δ. Α΄) prints the report itself.
  const PrintLinks = ({ r }: { r: Referral }) => {
    const cls =
      "inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap";
    if (!r.students.some((rs) => rs.status === "RESOLVED")) {
      if (!isManagement || r.isDraft) return null;
      return (
        <a href={`/${locale}/teacher/referrals/${r.id}/print`} target="_blank" rel="noopener noreferrer" className={cls}>
          <Printer className="w-3.5 h-3.5" />
          Καταγγελία
        </a>
      );
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        <a href={`/${locale}/teacher/referrals/${r.id}/print`} target="_blank" rel="noopener noreferrer" className={cls}>
          <Printer className="w-3.5 h-3.5" />
          Απόφαση
        </a>
        <a href={`/${locale}/teacher/referrals/${r.id}/letter`} target="_blank" rel="noopener noreferrer" className={cls}>
          <Printer className="w-3.5 h-3.5" />
          Επιστολή γονέων
        </a>
      </div>
    );
  };

  const TableHead = ({ showFiler }: { showFiler: boolean }) => (
    <thead>
      <tr className="border-b border-slate-100">
        <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Αρ.</th>
        <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Ημερομηνία</th>
        {showFiler && <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Καταγγέλλων</th>}
        <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Λεπτομέρειες</th>
        <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Μαθητές</th>
        <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Υπεύθυνος/η Β.Δ.</th>
        <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Κατάσταση</th>
        <th className="text-left px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Ενέργειες</th>
      </tr>
    </thead>
  );

  const Pagination = ({ total, label }: { total: number; label: string }) => {
    const totalPages = Math.ceil(total / limit);
    if (totalPages <= 1) return null;
    return (
      <div className="flex justify-between items-center px-4 py-3 border-t border-slate-100 text-xs text-slate-500">
        <span>{label} — σελίδα {page} από {totalPages}</span>
        <div className="flex gap-2">
          {page > 1 && <Link href={buildHref({ page: String(page - 1) })} className="px-3 py-1.5 rounded border border-slate-200 hover:bg-slate-50">Προηγούμενη</Link>}
          {page < totalPages && <Link href={buildHref({ page: String(page + 1) })} className="px-3 py-1.5 rounded border border-slate-200 hover:bg-slate-50">Επόμενη</Link>}
        </div>
      </div>
    );
  };

  // An examine card — full coloured border, per-student info, resolve and refer
  // up. `scope` is whose card it is: the homegroup headteacher (their groups'
  // students), the headmaster (students referred to them, and on to the
  // council) or the «Πειθαρχικό Συμβούλιο» headteacher.
  type Scope = "homegroup" | "headmaster" | "council";
  const GroupCard = ({ r, scope = "homegroup" }: { r: Referral; scope?: Scope }) => {
    const myStudents = r.students.filter((rs) =>
      scope === "homegroup"
        ? rs.groupId && headGroupIds.includes(rs.groupId)
        : scope === "headmaster"
          ? rs.level === "HEADMASTER" || rs.escalations.some((e) => e.toLevel === "HEADMASTER")
          : rs.level === "COUNCIL" || rs.escalations.some((e) => e.toLevel === "COUNCIL"),
    );
    type RS = (typeof myStudents)[number];
    const lite = (rs: RS) => ({ groupId: rs.groupId, level: rs.level, resolved: !!rs.resolution });
    // A measure the headmaster / council chose, waiting for the homegroup headteacher
    const awaitingCarryOut = (rs: RS) => rs.status === "PENDING" && !!rs.resolution;
    const carryOutLite = (rs: RS) => ({ groupId: rs.groupId, level: rs.level, hasDecision: !!rs.resolution, pending: rs.status === "PENDING" });
    const decidedBy = (rs: RS) =>
      rs.resolution ? `${LEVEL_LABEL[rs.resolution.decidedLevel]}${rs.resolution.resolvedBy?.name ? ` — ${rs.resolution.resolvedBy.name}` : ""}` : "";
    // Pending students this viewer decides now (others were referred up)
    const pendingMine = myStudents.filter((rs) => rs.status === "PENDING" && canResolveStudent(lite(rs), viewer));
    const escalatable = pendingMine.filter((rs) => canEscalate(lite(rs), viewer));
    const resolvedMine = myStudents.filter((rs) => rs.status === "RESOLVED");
    const badgeScope = scope === "homegroup" ? headGroupIds : undefined;
    const escalations = myStudents.flatMap((rs) => rs.escalations.map((e) => ({ ...e, student: rs.student.user?.name ?? "—" })));
    return (
      <div className={`rounded-2xl border-2 ${referralBorderClass(r, badgeScope)} bg-white overflow-hidden shadow-sm`}>
        {/* Card header */}
        <div className="px-5 py-4 border-b border-slate-100 bg-slate-50">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">
              <span className="text-slate-700">#{r.number}</span> · {staffDisplayName(r.filer)} · {fmtDisplayDate(r.date)}
              {r.location && ` · ${r.location}`}
            </p>
            <div className="flex items-center gap-2">
              {resolvedMine.length > 0 && <PrintLinks r={r} />}
              {/* Badge reflects only this headteacher's own students */}
              <ReferralStatusBadge referral={r} scopeGroupIds={badgeScope} />
            </div>
          </div>
          {/* When other homegroups are involved, show each headteacher's progress */}
          <ReferralGroupSignals referral={r} className="mt-2" />
          {r.title && <p className="mt-2 text-sm font-semibold text-slate-900">{r.title}</p>}
          <p className="mt-2 text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">{r.description}</p>
          {/* Full incident details — visible to everyone who can see the referral */}
          {(r.incidentTime || r.extraInfo) && (
            <div className="mt-2 space-y-0.5 text-xs text-slate-500">
              {r.incidentTime && (
                <p><span className="font-semibold text-slate-600">Ώρα συμβάντος:</span> {r.incidentTime}</p>
              )}
              {r.extraInfo && (
                <p className="whitespace-pre-wrap"><span className="font-semibold text-slate-600">Επιπλέον πληροφορίες:</span> {r.extraInfo}</p>
              )}
            </div>
          )}
          {referralRecommendations(r).length > 0 && (
            <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-700">
              <span className="font-semibold">Εισήγηση:</span>
              {recommendationsLabel(referralRecommendations(r))}
            </div>
          )}
          {/* Referred up: to whom, by whom, why */}
          {escalations.length > 0 && (
            <div className="mt-2 space-y-1">
              {escalations.map((e) => (
                <p key={e.id} className="rounded-lg bg-orange-50 border border-orange-200 px-2.5 py-1.5 text-xs text-orange-800">
                  <span className="font-semibold">Παραπομπή → {LEVEL_LABEL[e.toLevel]}</span>
                  {e.returnedAt && <span className="font-semibold text-slate-600"> (ακυρώθηκε — επέστρεψε στον/στη Β.Δ.)</span>} · {e.student} ·{" "}
                  {e.escalatedBy.name ?? "—"} · {fmtDisplayDate(e.createdAt)}
                  <span className="block text-orange-700 whitespace-pre-wrap">{e.reason}</span>
                </p>
              ))}
            </div>
          )}
        </div>

        {/* Student resolution buttons */}
        <div className="divide-y divide-slate-100">
          {pendingMine.length >= 2 && (
            <div className="px-5 py-3 bg-slate-50">
              {pendingMine.every((rs) => rs.level === "HOMEGROUP") ? (
                <ResolveReferralDialog
                  referralId={r.id}
                  studentNames={pendingMine.map((rs) => rs.student.user?.name ?? "").filter(Boolean)}
                  recommendations={referralRecommendations(r)}
                  canViewCounselorNotes={showCounselorNotes}
                  groupResolve
                  locale={locale}
                  periodsConfig={periodsConfig}
                  maxExpulsionDays={expulsionLimitFor(pendingMine.map((rs) => rs.level))}
                />
              ) : (
                <DecideExpulsionDialog
                  referralId={r.id}
                  referralStudentIds={pendingMine.map((rs) => rs.id)}
                  studentNames={pendingMine.map((rs) => rs.student.user?.name ?? "—")}
                  maxDays={expulsionLimitFor(pendingMine.map((rs) => rs.level))}
                  recommendation={referralRecommendations(r).length > 0 ? recommendationsLabel(referralRecommendations(r)) : null}
                />
              )}
              <p className="text-xs text-slate-400 mt-1 pl-1">Κοινό παιδαγωγικό μέτρο για όλους</p>
              {escalatable.length >= 2 && (
                <div className="mt-2">
                  <EscalateReferralDialog
                    referralId={r.id}
                    referralStudentIds={escalatable.map((rs) => rs.id)}
                    studentNames={escalatable.map((rs) => rs.student.user?.name ?? "—")}
                    label={`${ESCALATE_TO_LABEL[nextLevel(escalatable[0]!.level)!]} (όλοι)`}
                  />
                </div>
              )}
            </div>
          )}

          {myStudents.map((rs) =>
            rs.status === "RESOLVED" ? (
              <div key={rs.id} className="px-5 py-4 bg-green-50/40">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-600">{rs.student.user?.name}</p>
                    <p className="text-xs text-slate-400">{rs.group?.name}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StudentInfoDialog
                      studentId={rs.studentId}
                      excludeReferralId={r.id}
                      studentName={rs.student.user?.name ?? undefined}
                    />
                    <span className="text-xs font-medium text-green-700 bg-green-100 border border-green-200 px-2.5 py-1 rounded-lg">
                      {rs.resolution ? resolutionSummary(rs.resolution) : "Επιλύθηκε"}
                    </span>
                    {rs.resolution && rs.resolution.resolvedById === userId && (
                      <UnlockResolutionDialog
                        resolutionId={rs.resolution.id}
                        studentName={rs.student.user?.name ?? "—"}
                        currentSummary={resolutionSummary(rs.resolution)}
                        hasPendingUnlock={rs.unlockRequests.length > 0}
                      />
                    )}
                  </div>
                </div>
                {/* Punishment details — what exactly was imposed, by whom */}
                {rs.resolution && (
                  <div className="mt-2 text-xs text-slate-500 space-y-0.5">
                    {rs.resolution.actionDetails && <p>{rs.resolution.actionDetails}</p>}
                    {rs.resolution.expulsionDays.length > 0 && (
                      <p>
                        Ημέρες: {rs.resolution.expulsionDays.map((d) => expulsionDayLabel(d, fmtDisplayDate)).join(", ")}
                      </p>
                    )}
                    <p className="text-slate-400">
                      {rs.resolution.decidedLevel !== "HOMEGROUP" && `${LEVEL_LABEL[rs.resolution.decidedLevel]}: `}
                      {rs.resolution.resolvedBy?.name ?? "—"} · {fmtDisplayDate(rs.resolution.resolvedAt)}
                      {rs.resolution.decidedLevel !== "HOMEGROUP" && rs.resolution.carriedOutBy?.name && (
                        <> · εκτέλεση: {rs.resolution.carriedOutBy.name}</>
                      )}
                    </p>
                  </div>
                )}
              </div>
            ) : awaitingCarryOut(rs) && canCarryOut(carryOutLite(rs), viewer) ? (
              // Back from the headmaster / council: carry the measure out
              <div key={rs.id} className="px-5 py-3">
                <ResolveReferralDialog
                  referralId={r.id}
                  referralStudentId={rs.id}
                  studentNames={[rs.student.user?.name ?? "—"]}
                  recommendations={referralRecommendations(r)}
                  canViewCounselorNotes={showCounselorNotes}
                  locale={locale}
                  periodsConfig={periodsConfig}
                  carryOut={{
                    referralStudentIds: [rs.id],
                    decidedDays: rs.resolution!.decidedDays ?? 1,
                    decidedBy: decidedBy(rs),
                    decisionNotes: rs.resolution!.notes,
                  }}
                />
                <div className="flex items-center justify-between gap-2 mt-1 pl-1">
                  <p className="text-xs text-slate-400">{rs.group?.name}</p>
                  <StudentInfoDialog studentId={rs.studentId} excludeReferralId={r.id} studentName={rs.student.user?.name ?? undefined} />
                </div>
              </div>
            ) : awaitingCarryOut(rs) ? (
              // Measure chosen; the homegroup headteacher has yet to carry it out
              <div key={rs.id} className="px-5 py-3 flex items-center justify-between gap-3 bg-orange-50/40">
                <div>
                  <p className="text-sm font-semibold text-slate-700">{rs.student.user?.name}</p>
                  <p className="text-xs text-slate-400">{rs.group?.name}</p>
                </div>
                <div className="text-right">
                  <span className="text-xs font-medium text-orange-700 bg-orange-100 border border-orange-200 px-2.5 py-1 rounded-lg">
                    {resolutionSummary(rs.resolution!)}
                  </span>
                  <p className="mt-1 text-[11px] text-slate-500">{decidedBy(rs)} · εκκρεμεί εκτέλεση από Β.Δ. τμήματος</p>
                  {rs.resolution!.resolvedById === userId && (
                    <div className="mt-1.5">
                      <UnlockResolutionDialog
                        resolutionId={rs.resolution!.id}
                        studentName={rs.student.user?.name ?? "—"}
                        currentSummary={resolutionSummary(rs.resolution!)}
                        hasPendingUnlock={rs.unlockRequests.length > 0}
                      />
                    </div>
                  )}
                </div>
              </div>
            ) : !canResolveStudent(lite(rs), viewer) ? (
              // Referred up — decided at another level now
              <div key={rs.id} className="px-5 py-3 flex items-center justify-between gap-3 bg-orange-50/40">
                <div>
                  <p className="text-sm font-semibold text-slate-700">{rs.student.user?.name}</p>
                  <p className="text-xs text-slate-400">{rs.group?.name}</p>
                </div>
                <span className="text-xs font-medium text-orange-700 bg-orange-100 border border-orange-200 px-2.5 py-1 rounded-lg">
                  {rs.level === "HOMEGROUP" ? "Επέστρεψε στον/στη Β.Δ. τμήματος" : `Παραπέμφθηκε: ${LEVEL_LABEL[rs.level]}`}
                </span>
              </div>
            ) : (
              <div key={rs.id} className="px-5 py-3">
                {rs.level === "HOMEGROUP" ? (
                  <ResolveReferralDialog
                    referralId={r.id}
                    referralStudentId={rs.id}
                    studentNames={[rs.student.user?.name ?? ""]}
                    recommendations={referralRecommendations(r)}
                    canViewCounselorNotes={showCounselorNotes}
                    locale={locale}
                    periodsConfig={periodsConfig}
                    maxExpulsionDays={EXPULSION_MAX_DAYS[rs.level]}
                  />
                ) : (
                  // Headmaster / council: an expulsion — they set only its days
                  <DecideExpulsionDialog
                    referralId={r.id}
                    referralStudentIds={[rs.id]}
                    studentNames={[rs.student.user?.name ?? "—"]}
                    maxDays={EXPULSION_MAX_DAYS[rs.level]}
                    recommendation={referralRecommendations(r).length > 0 ? recommendationsLabel(referralRecommendations(r)) : null}
                  />
                )}
                {(canEscalate(lite(rs), viewer) ||
                  canRequestReturn({ level: rs.level, resolved: !!rs.resolution, pendingReturn: false }, viewer)) && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {canEscalate(lite(rs), viewer) && (
                      <EscalateReferralDialog
                        referralId={r.id}
                        referralStudentIds={[rs.id]}
                        studentNames={[rs.student.user?.name ?? "—"]}
                        label={ESCALATE_TO_LABEL[nextLevel(rs.level)!]!}
                      />
                    )}
                    {/* Referred to the headmaster by mistake: back to the Β.Δ. (admin approves) */}
                    {canRequestReturn({ level: rs.level, resolved: !!rs.resolution, pendingReturn: false }, viewer) && (
                      <ReturnReferralDialog
                        referralStudentId={rs.id}
                        studentName={rs.student.user?.name ?? "—"}
                        pending={rs.returnRequests.length > 0}
                      />
                    )}
                  </div>
                )}
                <div className="flex items-center justify-between gap-2 mt-1 pl-1">
                  <p className="text-xs text-slate-400">{rs.group?.name}</p>
                  <StudentInfoDialog
                    studentId={rs.studentId}
                    excludeReferralId={r.id}
                    studentName={rs.student.user?.name ?? undefined}
                  />
                </div>
              </div>
            )
          )}
        </div>
      </div>
    );
  };

  // A tab's list: cards (or the compact table) for one scope.
  const listContent = (list: Referral[], scope: Scope, empty: string) =>
    compact ? (
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <CompactReferralTable
            referrals={list}
            numberHref={numberHref}
            scopeGroupIds={scope === "homegroup" ? headGroupIds : undefined}
            empty={empty}
          />
        </CardContent>
      </Card>
    ) : (
      <div className="space-y-3">
        {list.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-4 py-12 text-center text-slate-400">
            <AlertTriangle className="w-8 h-8 mx-auto mb-2 opacity-30" />
            {empty}
          </div>
        ) : (
          list.map((r) => <GroupCard key={r.id} r={r} scope={scope} />)
        )}
      </div>
    );

  const myFiledCard = (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Δελτία που υπέβαλα ({myTotal})</CardTitle>
      </CardHeader>
      <CardContent className="p-0 overflow-x-auto">
        {compact ? (
          <CompactReferralTable referrals={myReferrals} numberHref={numberHref} empty="Δεν έχετε υποβάλει καταγγελίες" />
        ) : (
        <table className="w-full text-sm min-w-[680px]">
          <TableHead showFiler={false} />
          <tbody className="divide-y divide-slate-50">
            {myReferrals.map((r) => (
              <ReferralRow key={r.id} r={r} showFiler={false} />
            ))}
            {myReferrals.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-12 text-center text-slate-400">
                <AlertTriangle className="w-8 h-8 mx-auto mb-2 opacity-30" />
                Δεν έχετε υποβάλει καταγγελίες
              </td></tr>
            )}
          </tbody>
        </table>
        )}
      </CardContent>
      <Pagination total={myTotal} label="Δελτία" />
    </Card>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="text-2xl font-bold text-slate-900">Καταγγελίες</h2>
        <div className="flex items-center gap-2 flex-wrap">
        <ReferralViewToggle
          compact={compact}
          fullHref={buildHref({ view: undefined })}
          compactHref={buildHref({ view: "compact" })}
        />
        <Link
          href={`/${locale}/teacher/referrals/new`}
          className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700"
        >
          <Plus className="w-4 h-4" />
          Νέα Καταγγελία
        </Link>
        </div>
      </div>

      {/* Search — referral no. / student name / student ID / filing teacher */}
      {canSearch && (
        <form method="GET" className="flex gap-2 flex-wrap items-center">
          {statusFilter && <input type="hidden" name="status" value={statusFilter} />}
          {compact && <input type="hidden" name="view" value="compact" />}
          {groupFilter && <input type="hidden" name="group" value={groupFilter} />}
          <select
            name="stype"
            defaultValue={searchTab}
            className="h-9 px-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
          >
            <option value="number">Αρ. Καταγγελίας</option>
            <option value="student">Όνομα Μαθητή</option>
            <option value="studentId">Αρ. Μητρώου</option>
            <option value="filer">Εκπαιδευτικός</option>
          </select>
          <input
            name="q"
            defaultValue={searchQuery}
            placeholder="Αναζήτηση…"
            className="h-9 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 min-w-48"
          />
          <button type="submit" className="h-9 px-4 rounded-lg bg-slate-800 text-white text-sm font-medium hover:bg-slate-700">
            Αναζήτηση
          </button>
          {searchQuery && (
            <Link href={buildHref({ q: undefined, stype: undefined, page: undefined })} className="h-9 px-2 flex items-center text-sm text-slate-400 hover:text-slate-700">
              Καθαρισμός
            </Link>
          )}
        </form>
      )}

      {/* Who decides: the homegroup headteacher's, the headmaster's and the
          council headteacher's queues first, then the referrals I filed. */}
      {isHeadteacherB || isHeadmaster || isCouncil ? (
        <ReferralTabs
          tabs={[
            ...(isHeadmaster
              ? [
                  {
                    key: "headmaster",
                    label: "Παραπομπές προς εμένα",
                    count: headmasterQueue.length,
                    highlight: true,
                    content: listContent(headmasterQueue, "headmaster", "Δεν υπάρχουν παραπομπές προς εξέταση"),
                  },
                  {
                    key: "headmasterHistory",
                    label: "Ιστορικό παραπομπών",
                    count: headmasterHistory.length,
                    content: listContent(headmasterHistory, "headmaster", "Δεν υπάρχουν παραπομπές"),
                  },
                ]
              : []),
            ...(isCouncil
              ? [
                  {
                    key: "council",
                    label: "Πειθαρχικό Συμβούλιο",
                    count: councilQueue.length,
                    highlight: true,
                    content: listContent(councilQueue, "council", "Δεν υπάρχουν παραπομπές στο Πειθαρχικό Συμβούλιο"),
                  },
                  {
                    key: "councilHistory",
                    label: "Ιστορικό Συμβουλίου",
                    count: councilHistory.length,
                    content: listContent(councilHistory, "council", "Δεν υπάρχουν αποφάσεις του Συμβουλίου"),
                  },
                ]
              : []),
            ...(isHeadteacherB
              ? [
                  {
                    key: "examine",
                    label: "Προς εξέταση",
                    count: groupReferrals.length,
                    highlight: true,
                    content: listContent(groupReferrals, "homegroup", "Δεν υπάρχουν καταγγελίες προς εξέταση"),
                  },
                  {
                    key: "history",
                    label: "Ιστορικό",
                    count: groupHistory.length,
                    content: listContent(groupHistory, "homegroup", "Δεν υπάρχουν επιλυμένες καταγγελίες"),
                  },
                ]
              : []),
            {
              key: "mine",
              label: "Δελτία που υπέβαλα",
              count: myTotal,
              content: myFiledCard,
            },
          ]}
        />
      ) : (
        myFiledCard
      )}
      {/* Management: all referrals */}
      {isManagement && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <CardTitle className="text-base">Όλες οι Καταγγελίες ({allTotal})</CardTitle>
              <form method="GET" className="flex gap-2 flex-wrap">
                {compact && <input type="hidden" name="view" value="compact" />}
                <select name="status" defaultValue={statusFilter ?? "ALL"}
                  className="h-8 px-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white">
                  <option value="ALL">Όλες</option>
                  <option value="PENDING">Εκκρεμείς</option>
                  <option value="RESOLVED">Επιλυμένες</option>
                </select>
                <select name="group" defaultValue={groupFilter ?? ""}
                  className="h-8 px-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white">
                  <option value="">Όλα τα τμήματα</option>
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <button type="submit" className="h-8 px-3 rounded-lg bg-slate-800 text-white text-xs font-medium hover:bg-slate-700">Φίλτρο</button>
                {(statusFilter || groupFilter) && <Link href="?" className="h-8 px-2 flex items-center text-xs text-slate-400 hover:text-slate-700">Καθαρισμός</Link>}
              </form>
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {compact ? (
              <CompactReferralTable referrals={allReferrals} numberHref={numberHref} empty="Δεν βρέθηκαν καταγγελίες" />
            ) : (
            <table className="w-full text-sm min-w-[700px]">
              <TableHead showFiler={true} />
              <tbody className="divide-y divide-slate-50">
                {allReferrals.map((r) => (
                  <ReferralRow key={r.id} r={r} showFiler={true} />
                ))}
                {allReferrals.length === 0 && (
                  <tr><td colSpan={8} className="px-4 py-12 text-center text-slate-400">
                    <AlertTriangle className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    Δεν βρέθηκαν καταγγελίες
                  </td></tr>
                )}
              </tbody>
            </table>
            )}
          </CardContent>
          <Pagination total={allTotal} label="Καταγγελίες" />
        </Card>
      )}

    </div>
  );
}
