import { db } from "@/server/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/server/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getNow, utcMidnight } from "@/lib/dates";
import { getDayOverrides } from "@/server/substitutions";
import { cn } from "@/lib/utils";
import { StudentList, type DayRow } from "./StudentList";
import { todayPeriods as loadTodayPeriods } from "@/server/periodNow";
import { isMeetingRow, shownPeriod, storedPeriodAt } from "@/lib/homegroupPeriod";
import { getTranslations } from "next-intl/server";
import { locateHref, parseLocateTab, studentSearchWhere, type LocateTab } from "@/lib/studentSearch";
import { suggestionList } from "@/lib/textSearch";
import { SuggestInput } from "@/components/SuggestInput";
import type { Prisma } from "@/generated/prisma/client";
import { Search } from "lucide-react";
import { WhereaboutsTabs } from "@/components/whereabouts/WhereaboutsTabs";

/** «Πού βρίσκεται;» → «Μαθητές/τριες · τώρα»: where a student is right now (the live locator). */
export default async function TeacherLocatePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string; groupId?: string; grade?: string; q?: string }>;
}) {
  const { locale } = await params;
  const session = await getServerSession(authOptions);
  if (!session) redirect(`/${locale}/login/staff`);

  const t = await getTranslations("locate");

  const { tab: tabParam, groupId, grade, q } = await searchParams;
  const tab = parseLocateTab(tabParam);
  const query = (q ?? "").trim();

  // Current filter state — links merge overrides on top so switching tab /
  // year / group never resets the other filters.
  const current = { tab, grade, groupId, q: query };

  const now = getNow();

  const gradeNum = grade ? parseInt(grade) : undefined;

  const today = utcMidnight(now);
  const dayOfWeek = now.getDay();
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const schoolDow = isWeekend ? 1 : dayOfWeek;

  // Today's rows and the one under way, from «Ωράριο περιόδων» (the next row
  // during a break). Rows are what the day shows: an inserted homegroup period
  // is a row of its own and the lessons after it move down one.
  const day = await loadTodayPeriods(today, schoolDow);
  const { meeting } = day;
  const currentPeriod = day.currentRow;
  const rowNumbers = Array.from({ length: day.rows }, (_, i) => i + 1);

  // Homeroom groups only (group-browse tab)
  const homeroomGroups = tab === "group" && gradeNum
    ? await db.group.findMany({
        where: { grade: gradeNum, students: { some: {} } },
        orderBy: [{ grade: "asc" }, { name: "asc" }],
      })
    : [];

  // Which students to load depends on the active tab: the selected homeroom
  // group, or the name/ID search query.
  const studentWhere: Prisma.StudentProfileWhereInput | null =
    tab === "group"
      ? groupId
        ? { groupId, user: { isActive: true } }
        : null
      : studentSearchWhere(tab, query);

  const students = studentWhere
    ? await db.studentProfile.findMany({
        where: studentWhere,
        include: {
          user: { select: { name: true } },
          group: { select: { name: true } },
          attendance: {
            where: { date: today },
            include: { timetableSlot: { select: { period: true } } },
          },
        },
        orderBy: { user: { name: "asc" } },
        ...(tab === "group" ? {} : { take: 50 }),
      })
    : [];

  // Per-student attendance by the row it is shown on (a lesson's stored period
  // moves down after an inserted homegroup period; the homegroup register is
  // stored under its own row).
  const periodAttendance: Record<string, Record<number, string>> = {};
  for (const s of students) {
    periodAttendance[s.id] = {};
    for (const a of s.attendance) {
      const row = a.timetableSlot ? shownPeriod(a.timetableSlot.period, meeting) : (a.intercalaryPeriod ?? 0);
      // Absence covered by an exit permit shows yellow, not red
      periodAttendance[s.id]![row] = a.exitPermitId ? "PERMIT" : a.status;
    }
  }

  // Activity and schedule data — pre-fetched for all students so client expand is instant
  const activityPeriodSets: Record<string, Set<number>> = {};
  const schedules: Record<string, DayRow[]> = {};

  if (students.length > 0 && !isWeekend) {
    const studentIds = students.map((s) => s.id);

    const [subjectEnrollments, dayActivities] = await Promise.all([
      db.studentGroup.findMany({
        where: { studentProfileId: { in: studentIds } },
        select: { studentProfileId: true, groupId: true },
      }),
      db.activity.findMany({
        where: { date: today, participants: { some: { studentId: { in: studentIds } } } },
        include: { participants: { select: { studentId: true } } },
        orderBy: { startPeriod: "asc" },
      }),
    ]);

    for (const act of dayActivities) {
      for (const p of act.participants) {
        if (!activityPeriodSets[p.studentId]) activityPeriodSets[p.studentId] = new Set();
        for (let period = act.startPeriod; period <= act.endPeriod; period++) {
          activityPeriodSets[p.studentId]!.add(period);
        }
      }
    }

    const allGroupIds = [
      ...new Set([
        ...students.map((s) => s.groupId).filter(Boolean),
        ...subjectEnrollments.map((e) => e.groupId),
      ]),
    ] as string[];

    const daySlots = allGroupIds.length > 0
      ? await db.timetableSlot.findMany({
          where: { groupId: { in: allGroupIds }, dayOfWeek: schoolDow },
          include: {
            course: { select: { name: true } },
            staff: { include: { user: { select: { name: true } } } },
          },
        })
      : [];

    const slotsByGroup: Record<string, typeof daySlots> = {};
    for (const slot of daySlots) {
      if (!slotsByGroup[slot.groupId]) slotsByGroup[slot.groupId] = [];
      slotsByGroup[slot.groupId]!.push(slot);
    }

    const subjectsByStudent: Record<string, string[]> = {};
    for (const e of subjectEnrollments) {
      if (!subjectsByStudent[e.studentProfileId]) subjectsByStudent[e.studentProfileId] = [];
      subjectsByStudent[e.studentProfileId]!.push(e.groupId);
    }

    const actByPeriodByStudent: Record<string, Record<number, string>> = {};
    for (const act of dayActivities) {
      for (const p of act.participants) {
        if (!actByPeriodByStudent[p.studentId]) actByPeriodByStudent[p.studentId] = {};
        for (let period = act.startPeriod; period <= act.endPeriod; period++) {
          actByPeriodByStudent[p.studentId]![period] = act.name;
        }
      }
    }

    // Today's finalized substitution plan — override teacher/room per group+period
    const overrides = await getDayOverrides(today);
    const overrideByGroupPeriod = new Map<string, NonNullable<typeof overrides>["entries"][number]>();
    if (overrides) {
      for (const e of overrides.entries) {
        if (e.groupId && e.period != null) overrideByGroupPeriod.set(`${e.groupId}:${e.period}`, e);
      }
    }

    for (const s of students) {
      const periodMap: Record<number, typeof daySlots[0]> = {};
      const studentGroupIds = [s.groupId, ...(subjectsByStudent[s.id] ?? [])].filter(Boolean) as string[];
      for (const slot of slotsByGroup[s.groupId ?? ""] ?? []) periodMap[slot.period] = slot;
      for (const gId of subjectsByStudent[s.id] ?? []) {
        for (const slot of slotsByGroup[gId] ?? []) periodMap[slot.period] = slot;
      }
      const actByPeriod = actByPeriodByStudent[s.id] ?? {};
      schedules[s.id] = rowNumbers.map((row) => {
        if (isMeetingRow(row, meeting)) {
          return { period: row, courseName: t("homegroupPeriod"), room: null, staffName: null, isActivity: !!actByPeriod[row], activityName: actByPeriod[row] };
        }
        const p = storedPeriodAt(row, meeting);
        const ovr = studentGroupIds
          .map((gid) => overrideByGroupPeriod.get(`${gid}:${p}`))
          .find(Boolean);
        const baseStaff =
          periodMap[p]?.staff?.scheduleName ?? periodMap[p]?.staffName ?? periodMap[p]?.staff?.user?.name ?? null;
        const ovrStaff = ovr
          ? ovr.substituteStaff?.scheduleName ??
            (ovr.kind === "STUDY_HALL" ? "Φ/δι εφημ ΒΔ" : ovr.kind === "CHAPERONE_HALL" ? "Φ/δι Συνοδοί" : ovr.kind === "RELEASE" ? "Αποχώρηση" : baseStaff)
          : null;
        return {
          period: row,
          courseName: periodMap[p]?.course.name ?? null,
          room: ovr?.newRoom ?? periodMap[p]?.room ?? null,
          staffName: ovr ? ovrStaff : baseStaff,
          isActivity: !!actByPeriod[row],
          activityName: actByPeriod[row],
        };
      });
    }
  }

  // Serialize Sets → arrays for client component
  const activityPeriods: Record<string, number[]> = {};
  for (const [id, ps] of Object.entries(activityPeriodSets)) {
    activityPeriods[id] = Array.from(ps);
  }

  const selectedGroup = groupId ? homeroomGroups.find((g) => g.id === groupId) ?? null : null;

  // Autocomplete for the search tabs: real names / student IDs from the DB
  const suggestionRows =
    tab === "group"
      ? []
      : await db.studentProfile.findMany({
          where: { user: { isActive: true } },
          select: { studentId: true, user: { select: { name: true } } },
        });
  const suggestions = suggestionList(
    suggestionRows.map((s) => (tab === "name" ? s.user?.name : s.studentId))
  );

  const studentRows = students.map((s) => ({
    id: s.id,
    studentId: s.studentId,
    // In group-browse mode the homegroup is already shown in the header, so we
    // only annotate each row with it when results span groups (name/ID search).
    groupName: tab === "group" ? null : s.group?.name ?? null,
    user: { name: s.user?.name },
  }));

  const tabs: { key: LocateTab; label: string }[] = [
    { key: "group", label: t("searchTabGroup") },
    { key: "name", label: t("searchTabName") },
    { key: "id", label: t("searchTabId") },
  ];

  return (
    <div className="space-y-6">
      <WhereaboutsTabs
        active="students"
        basePath={`/${locale}/teacher/whereabouts`}
        studentsHref={`/${locale}/teacher/whereabouts/students`}
      />
      {!isWeekend && (
        <p className="text-slate-500 text-sm -mt-2">
          {t("currentPeriod", { period: currentPeriod, time: now.toLocaleTimeString("el-GR", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Nicosia" }) })}
        </p>
      )}

      {/* Search mode tabs */}
      <div className="flex gap-1 border-b border-slate-200">
        {tabs.map((tb) => (
          <Link
            key={tb.key}
            href={locateHref(current, { tab: tb.key })}
            className={cn(
              "px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors",
              tab === tb.key
                ? "border-emerald-600 text-emerald-700"
                : "border-transparent text-slate-500 hover:text-slate-800"
            )}
          >
            {tb.label}
          </Link>
        ))}
      </div>

      {tab === "group" ? (
        <>
          {/* Step 1 — Year */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("year")}</p>
            <div className="flex gap-2 flex-wrap">
              {[1, 2, 3].map((g) => (
                <Link
                  key={g}
                  /* Switching year clears the group selection (it belongs to the old year). */
                  href={locateHref(current, { grade: String(g), groupId: g === gradeNum ? groupId : undefined })}
                  className={cn(
                    "h-10 px-6 rounded-xl text-sm font-medium transition-colors border",
                    gradeNum === g
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-white text-slate-600 border-slate-200 hover:border-emerald-400 hover:text-emerald-700"
                  )}
                >
                  {t("yearN", { n: g })}
                </Link>
              ))}
            </div>
          </div>

          {/* Step 2 — Homegroup */}
          {gradeNum && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("homegroup")}</p>
              <div className="flex gap-2 flex-wrap">
                {homeroomGroups.map((g) => (
                  <Link
                    key={g.id}
                    href={locateHref(current, { groupId: g.id })}
                    className={cn(
                      "h-10 px-5 rounded-xl text-sm font-medium transition-colors border",
                      groupId === g.id
                        ? "bg-slate-800 text-white border-slate-800"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-400 hover:text-slate-800"
                    )}
                  >
                    {g.name}
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Step 3 — Students */}
          {groupId && selectedGroup && (
            <StudentList
              students={studentRows}
              groupName={selectedGroup.name}
              schedules={schedules}
              periodAttendance={periodAttendance}
              activityPeriods={activityPeriods}
              currentPeriod={currentPeriod}
              isWeekend={isWeekend}
              locale={locale}
            />
          )}

          {!gradeNum && <p className="text-sm text-slate-400">{t("selectYear")}</p>}
          {gradeNum && !groupId && homeroomGroups.length === 0 && (
            <p className="text-sm text-slate-400">{t("noHomegroups", { n: gradeNum })}</p>
          )}
        </>
      ) : (
        <>
          {/* Name / ID search */}
          <form method="GET" className="flex gap-2 flex-wrap">
            <input type="hidden" name="tab" value={tab} />
            {/* Keep the group-tab selection alive while searching */}
            {grade && <input type="hidden" name="grade" value={grade} />}
            {groupId && <input type="hidden" name="groupId" value={groupId} />}
            <div className="relative flex-1 min-w-52">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <SuggestInput
                name="q"
                defaultValue={query}
                autoFocus
                placeholder={tab === "name" ? t("searchByName") : t("searchById")}
                suggestions={suggestions}
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </form>

          {query && students.length > 0 && (
            <StudentList
              students={studentRows}
              groupName={t("results")}
              schedules={schedules}
              periodAttendance={periodAttendance}
              activityPeriods={activityPeriods}
              currentPeriod={currentPeriod}
              isWeekend={isWeekend}
              locale={locale}
            />
          )}

          {!query && <p className="text-sm text-slate-400">{t("enterSearch")}</p>}
          {query && students.length === 0 && (
            <p className="text-sm text-slate-400">{t("noResults")}</p>
          )}
        </>
      )}
    </div>
  );
}
