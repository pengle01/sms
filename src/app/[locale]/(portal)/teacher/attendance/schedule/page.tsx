import { getServerSession } from "next-auth";
import { authOptions } from "@/server/auth";
import { redirect } from "next/navigation";
import type { Role } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { getNow, utcMidnight, localDateStr, fmtDisplayDate } from "@/lib/dates";
import { getSpecialDaysInRange, buildDayTypeMap, buildDayMeetingMap, isHolidayType } from "@/lib/calendar";
import { groupByPeriod } from "@/lib/periods";
import { coverMarkedKeys, type AdHocCover } from "@/lib/coverMarked";
import { REGISTER_SELECT, isRegisterRow } from "@/lib/exitPermit";
import { loadAdHocCovers } from "@/server/adHocCovers";
import { unavailableWeek } from "@/server/unavailability";
import { rowsForDay, storedPeriodAt, isMeetingRow, isLessonCancelled } from "@/lib/homegroupPeriod";
import { getHomegroupOptions, ownHomegroups } from "@/server/homegroupPeriod";
import { HomegroupPicker } from "@/components/attendance/HomegroupPicker";
import { getSchoolYear, getPeriodsPerDay } from "@/lib/schoolConfig";
import { isWithinSchoolYear } from "@/lib/schoolYear";
import Link from "next/link";
import { CheckCircle2, ClipboardList, AlertCircle, ChevronLeft, ChevronRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { RefreshAfterAttendance } from "@/components/attendance/RefreshAfterAttendance";
import { PrintTimetableLink } from "@/components/timetable/PrintTimetableLink";

type Slot = {
  id: string;
  dayOfWeek: number;
  period: number;
  room: string | null;
  groupId: string;
  course: { name: string };
  group: { name: string };
};

function getMondayOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  return d;
}

export default async function TeacherSchedulePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ week?: string }>;
}) {
  const { locale } = await params;
  const { week: weekParam } = await searchParams;
  const session = await getServerSession(authOptions);
  if (!session?.user) redirect(`/${locale}/login/staff`);

  const tNav = await getTranslations("nav");
  const t = await getTranslations("attendance");
  const tCommon = await getTranslations("common");
  const tCal = await getTranslations("calendar");

  const staff = await db.staffProfile.findUnique({
    where: { userId: session.user.id },
    include: {
      homeroomGroups: { select: { id: true, name: true } },
      homeroomHeadGroups: { select: { id: true, name: true } },
    },
  });
  if (!staff && (session.user.role as Role) === "TEACHER") redirect(`/${locale}/teacher/setup`);

  const now = getNow();
  const todayStr = localDateStr(now);
  const todayDow = now.getDay();

  const weekOffset = weekParam ? parseInt(weekParam) : 0;

  const baseMon = getMondayOfWeek(now);
  baseMon.setDate(baseMon.getDate() + weekOffset * 7);

  const dowToDateStr: Record<number, string> = {};
  for (let d = 1; d <= 5; d++) {
    const dt = new Date(baseMon);
    dt.setDate(baseMon.getDate() + (d - 1));
    dowToDateStr[d] = localDateStr(dt);
  }

  const weekStartStr = dowToDateStr[1]!;
  const weekEndStr   = dowToDateStr[5]!;
  const isFutureWeek = weekStartStr > todayStr;
  const isCurrentWeek = weekOffset === 0;

  function isPastOrToday(dow: number) {
    return (dowToDateStr[dow] ?? "") <= todayStr;
  }

  const slots: Slot[] = staff
    ? await db.timetableSlot.findMany({
        where: { staffId: staff.id },
        include: { course: true, group: true },
        orderBy: [{ dayOfWeek: "asc" }, { period: "asc" }],
      })
    : [];

  // dow → period → EVERY lesson then (combined groups can share a period)
  const unavailable = await unavailableWeek(staff?.scheduleName);
  const slotMap: Record<number, Map<number, Slot[]>> = {};
  for (let dow = 1; dow <= 5; dow++) slotMap[dow] = groupByPeriod(slots.filter((s) => s.dayOfWeek === dow));

  const weekDates = [1, 2, 3, 4, 5].map((d) => utcMidnight(dowToDateStr[d]!));
  const specialDays = await getSpecialDaysInRange(weekDates[0]!, weekDates[4]!);
  const yearRanges = await getSchoolYear();
  const dayTypeMap = buildDayTypeMap(specialDays, weekDates);
  // «Υπευθυνότητα Τμήματος» days this week (inserted or replacing a period)
  const dayMeetingMap = buildDayMeetingMap(specialDays, weekDates);
  const hasMeeting = dayMeetingMap.size > 0;
  const myHomegroups = ownHomegroups(staff);
  const hasExcursion = weekDates.some(
    (d) => dayTypeMap.get(d.toISOString().slice(0, 10)) === "EXCURSION"
  );
  // The picker: on a homegroup-period day for teachers without a homegroup;
  // on an excursion day for everyone (cover another homegroup ad hoc).
  const homegroupOptions =
    hasExcursion || (hasMeeting && myHomegroups.length === 0) ? await getHomegroupOptions() : [];

  // Every period of each school day (Settings → periods per day), not just up
  // to the teacher's last lesson; plus the homegroup period when inserted.
  const periodsConfig = await getPeriodsPerDay();
  const rowsOn = (dow: number) => {
    const dayLength = Math.max(
      periodsConfig[dow] ?? 7,
      ...slots.filter((s) => s.dayOfWeek === dow).map((s) => s.period),
    );
    return rowsForDay(dayLength, dayMeetingMap.get(dowToDateStr[dow]!) ?? null);
  };
  const maxPeriod = Math.max(...[1, 2, 3, 4, 5].map(rowsOn));
  const periods = maxPeriod > 0 ? Array.from({ length: maxPeriod }, (_, i) => i + 1) : [];

  const markedSet = new Set<string>();
  const meetingMarked = new Set<string>(); // "date:period:groupId"
  const excursionMarked = new Set<string>(); // "date:groupId"

  if (!isFutureWeek) {
    const weekStart = utcMidnight(weekStartStr);
    const weekEnd   = utcMidnight(isCurrentWeek ? todayStr : weekEndStr);

    const queries: Promise<void>[] = [];

    if (slots.length > 0) {
      queries.push(
        db.attendance.findMany({
          where: {
            date: { gte: weekStart, lte: weekEnd },
            timetableSlotId: { in: slots.map((s) => s.id) },
          },
          select: { timetableSlotId: true, date: true, ...REGISTER_SELECT },
        }).then((existing) => {
          for (const e of existing) {
            if (!isRegisterRow(e)) continue; // a permit's pre-mark is not the register
            markedSet.add(`${e.timetableSlotId}::${e.date.toISOString().slice(0, 10)}`);
          }
        })
      );
    }

    if (hasMeeting && myHomegroups.length > 0) {
      for (const [iso, m] of dayMeetingMap) {
        queries.push(
          db.attendance.findMany({
            where: { intercalaryGroupId: { in: myHomegroups.map((g) => g.id) }, intercalaryPeriod: { in: m.periods }, date: utcMidnight(iso) },
            select: { intercalaryGroupId: true, intercalaryPeriod: true },
            distinct: ["intercalaryGroupId", "intercalaryPeriod"],
          }).then((rows) => { for (const r of rows) meetingMarked.add(`${iso}:${r.intercalaryPeriod}:${r.intercalaryGroupId}`); })
        );
      }
    }

    if (hasExcursion && myHomegroups.length > 0) {
      const excursionDates = weekDates.filter(
        (d) => dayTypeMap.get(d.toISOString().slice(0, 10)) === "EXCURSION"
      );
      if (excursionDates.length > 0) {
        const checks = excursionDates.map((d) => {
          const iso = d.toISOString().slice(0, 10);
          return db.attendance.findMany({
            where: { intercalaryGroupId: { in: myHomegroups.map((g) => g.id) }, intercalaryPeriod: 1, date: d },
            select: { intercalaryGroupId: true },
            distinct: ["intercalaryGroupId"],
          }).then((rows) => { for (const r of rows) excursionMarked.add(`${iso}:${r.intercalaryGroupId}`); });
        });
        queries.push(...checks);
      }
    }

    await Promise.all(queries);
  }

  // Finalized substitution assignments for me in this week → key "date:period"
  const subAssignments = new Map<
    string,
    { slotId: string | null; groupId: string; groupName: string; courseName: string | null; newRoom: string | null; isHall: boolean }
  >();
  if (staff) {
    // Study halls are NOT injected into anyone's grid — headteachers see them
    // on the dashboard card instead.
    const weekEntries = await db.substitutionPlanEntry.findMany({
      where: {
        plan: { status: "FINAL", date: { gte: utcMidnight(weekStartStr), lte: utcMidnight(weekEndStr) } },
        kind: { in: ["COVER", "SWAP"] },
        substituteStaffId: staff.id,
      },
      include: {
        plan: { select: { date: true } },
        group: { select: { id: true, name: true } },
        timetableSlot: { include: { course: { select: { name: true } } } },
      },
    });
    for (const e of weekEntries) {
      if (e.period == null || !e.group) continue;
      subAssignments.set(`${e.plan.date.toISOString().slice(0, 10)}:${e.period}`, {
        slotId: e.timetableSlotId,
        groupId: e.group.id,
        groupName: e.group.name,
        courseName: e.timetableSlot?.course.name ?? null,
        newRoom: e.newRoom,
        isHall: e.kind === "STUDY_HALL",
      });
    }
  }

  // Covers are saved under the absent teacher's slot: mark those taken too.
  const coverSlotIds = [...new Set([...subAssignments.values()].flatMap((a) => (a.slotId ? [a.slotId] : [])))];
  if (!isFutureWeek && coverSlotIds.length > 0) {
    const rows = await db.attendance.findMany({
      where: {
        date: { gte: utcMidnight(weekStartStr), lte: utcMidnight(isCurrentWeek ? todayStr : weekEndStr) },
        timetableSlotId: { in: coverSlotIds },
      },
      select: { timetableSlotId: true, date: true, ...REGISTER_SELECT },
    });
    for (const k of coverMarkedKeys(rows.filter((r) => isRegisterRow(r)))) markedSet.add(k);
  }

  // Classes I covered ad hoc this week («Αναπλήρωση τμήματος»), up to today
  const adHoc =
    staff && !isFutureWeek
      ? await loadAdHocCovers(staff.id, utcMidnight(weekStartStr), utcMidnight(isCurrentWeek ? todayStr : weekEndStr))
      : new Map<string, AdHocCover[]>();

  // My own lessons that a finalized plan covers/releases because I'm absent →
  // key "date:period". These cells are dimmed (someone else handles them).
  const absentOverrides = new Map<string, true>();
  if (staff) {
    const absentEntries = await db.substitutionPlanEntry.findMany({
      where: {
        plan: { status: "FINAL", date: { gte: utcMidnight(weekStartStr), lte: utcMidnight(weekEndStr) } },
        absentStaffId: staff.id,
      },
      select: { period: true, plan: { select: { date: true } } },
    });
    for (const e of absentEntries) {
      if (e.period == null) continue;
      absentOverrides.set(`${e.plan.date.toISOString().slice(0, 10)}:${e.period}`, true);
    }
  }

  const weekLabel = `${fmtDisplayDate(weekStartStr + "T00:00:00.000Z")} – ${fmtDisplayDate(weekEndStr + "T00:00:00.000Z")}`;

  const prevWeekHref = `?week=${weekOffset - 1}`;
  const nextWeekHref = `?week=${weekOffset + 1}`;
  const currentWeekHref = "?week=0";

  // Day label lookup using translations
  const dayLabel = (dow: number) => t(`daysShort.${dow}` as Parameters<typeof t>[0]);

  if (slots.length === 0) {
    return (
      <div className="space-y-4">
        <h2 className="text-2xl font-bold text-slate-900">{tNav("timetable")}</h2>
        <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {t("noSlots")}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <RefreshAfterAttendance />
      {/* Header + week navigation */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex-1">
          <h2 className="text-2xl font-bold text-slate-900">{tNav("timetable")}</h2>
          <div className="flex items-center gap-2 mt-0.5">
            <p className="text-slate-500 text-sm">{weekLabel}</p>
            {!isCurrentWeek && (
              <Link
                href={currentWeekHref}
                className="text-xs font-medium text-emerald-600 hover:text-emerald-700 transition-colors"
              >
                {t("thisWeek")}
              </Link>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1">
          {staff?.scheduleName && <PrintTimetableLink kind="teacher" value={staff.scheduleName} />}
          <Link
            href={prevWeekHref}
            className="h-9 w-9 flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition-colors"
            title={t("previousWeek")}
          >
            <ChevronLeft className="w-4 h-4" />
          </Link>
          <Link
            href={nextWeekHref}
            className="h-9 w-9 flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition-colors"
            title={t("nextWeek")}
          >
            <ChevronRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {isFutureWeek && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-500">
          {t("futureWeek")}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[520px] text-sm border-collapse">
          <thead>
            <tr>
              <th className="w-10 border-b border-slate-100 px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-400" />
              {([1, 2, 3, 4, 5] as const).map((dow) => {
                const dateStr = dowToDateStr[dow]!;
                const isToday = dateStr === todayStr;
                const past = isPastOrToday(dow);
                const [, mm, dd] = dateStr.split("-");
                const specialType = dayTypeMap.get(dateStr) ?? null;
                const isHoliday = isHolidayType(specialType);
                const isExcursion = specialType === "EXCURSION";
                const isIntercalary = specialType === "INTERCALARY";
                const isHomegroupDay = specialType === "HOMEGROUP_PERIOD";
                return (
                  <th
                    key={dow}
                    className={`border-b border-slate-100 px-3 py-3 text-center text-xs font-semibold ${
                      isHoliday
                        ? "bg-red-50 text-red-400"
                        : isExcursion
                        ? "bg-blue-50 text-blue-600"
                        : isToday
                        ? "bg-emerald-50 text-emerald-700"
                        : past
                        ? "text-slate-600"
                        : "text-slate-300"
                    }`}
                  >
                    <span className="uppercase tracking-wide">{dayLabel(dow)}</span>
                    <span className={`ml-1.5 text-[11px] font-normal ${isHoliday ? "text-red-300" : isToday ? "text-emerald-600" : past ? "text-slate-400" : "text-slate-300"}`}>
                      {dd}/{mm}
                    </span>
                    {isToday && !isHoliday && (
                      <span className="ml-1.5 inline-block rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-white leading-none align-middle">
                        {tCommon("today")}
                      </span>
                    )}
                    {isHoliday && (
                      <span className="block mt-1 text-[10px] font-medium text-red-400 normal-case">
                        {tCal("holiday")}
                      </span>
                    )}
                    {isExcursion && (
                      <span className="block mt-1 text-[10px] font-medium text-blue-500 normal-case">
                        {tCal("excursion")}
                      </span>
                    )}
                    {(isIntercalary || isHomegroupDay) && (
                      <span className="block mt-1 text-[10px] font-medium text-purple-500 normal-case">
                        {tCal(isIntercalary ? "intercalary" : "homegroupPeriod")}
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {periods.map((period) => (
              <tr key={period} className="border-b border-slate-50 last:border-0">
                <td className="px-3 py-2 text-center align-top text-xs font-semibold text-slate-400">
                  {period}
                </td>
                {([1, 2, 3, 4, 5] as const).map((dow) => {
                  const dateStr = dowToDateStr[dow]!;
                  const isToday = dateStr === todayStr;
                  const past = isPastOrToday(dow);
                  const specialType = dayTypeMap.get(dateStr) ?? null;
                  const isHoliday = isHolidayType(specialType);
                  const isDayExcursion = specialType === "EXCURSION";
                  const inYear = isWithinSchoolYear(utcMidnight(dateStr), yearRanges);
                  const canMark = past && !isFutureWeek && !isHoliday && inYear;

                  // «Υπευθυνότητα Τμήματος»: on an inserted day the lessons after
                  // the meeting row are shown one period later than stored.
                  const meeting = dayMeetingMap.get(dateStr) ?? null;
                  const dbPeriod = storedPeriodAt(period, meeting);
                  const isMeeting = isMeetingRow(period, meeting);

                  // Past the end of this day (e.g. a 7-period day in an 8-row week)
                  if (period > rowsOn(dow)) {
                    return <td key={dow} className="px-2 py-2 bg-slate-50/70" />;
                  }
                  const cellSlots = isMeeting ? [] : slotMap[dow]?.get(dbPeriod) ?? [];

                  // The homegroup period: own homegroups, plus any other homegroup
                  // through the picker (e.g. covering an absent homegroup teacher).
                  if (isMeeting && meeting) {
                    return (
                      <td key={dow} className={`px-2 py-2 align-top ${isToday && isCurrentWeek ? "bg-emerald-50/30" : ""}`}>
                        <div className={`rounded-lg px-2.5 py-2 border border-purple-200 bg-purple-50/50 space-y-1.5 ${canMark ? "" : "opacity-50"}`}>
                          <p className="text-[11px] font-semibold text-purple-700">{tCal("homegroupPeriod")}</p>
                          {myHomegroups.map((g) =>
                            canMark ? (
                              <Link
                                key={g.id}
                                href={`/${locale}/teacher/attendance/mark?groupId=${g.id}&period=${period}&date=${dateStr}&intercalary=1`}
                                className="flex items-center gap-1 text-xs font-semibold text-purple-900 hover:underline"
                              >
                                {g.name}
                                {meetingMarked.has(`${dateStr}:${period}:${g.id}`) ? (
                                  <CheckCircle2 className="w-3 h-3 text-purple-600" />
                                ) : (
                                  <ClipboardList className="w-3 h-3 text-purple-500" />
                                )}
                              </Link>
                            ) : (
                              <p key={g.id} className="text-xs font-semibold text-purple-800">{g.name}</p>
                            ),
                          )}
                          {/* Teachers without a homegroup may take any homegroup's register */}
                          {canMark && myHomegroups.length === 0 && (
                            <HomegroupPicker
                              locale={locale}
                              period={period}
                              date={dateStr}
                              groups={homegroupOptions}
                              compact
                            />
                          )}
                        </div>
                      </td>
                    );
                  }

                  // Each lesson of the period: one cell, or stacked in the cell
                  // when the teacher has more than one (combined groups).
                  const renderCell = (slot: Slot | undefined, Wrap: "td" | "div", cellKey: string | number) => {
                    const marked = slot ? markedSet.has(`${slot.id}::${dateStr}`) : false;
                    // Replaced by the homegroup period: the lesson doesn't happen
                    if (slot && isLessonCancelled(dbPeriod, meeting)) {
                      return (
                        <Wrap key={cellKey} className={`px-2 py-2 align-top ${isToday && isCurrentWeek ? "bg-emerald-50/30" : ""}`}>
                          <div className="rounded-lg px-3 py-2.5 border border-slate-200 bg-slate-50 opacity-70">
                            <p className="text-xs font-semibold leading-snug text-slate-400 line-through">{slot.course.name}</p>
                            <p className="mt-0.5 text-xs text-slate-400">{slot.group.name}</p>
                            <p className="mt-1 text-[11px] font-medium text-purple-600">{t("cancelledHomegroup")}</p>
                          </div>
                        </Wrap>
                      );
                    }

                    // Excursion day — normal schedule is suspended
                    if (isDayExcursion) {
                      // Period 1: each own homegroup's register, plus any other
                      // homegroup ad hoc through the picker.
                      if (period === 1) {
                        return (
                          <Wrap key={cellKey} className={`px-2 py-2 align-top ${isToday && isCurrentWeek ? "bg-blue-50/30" : ""}`}>
                            <div className={`rounded-lg px-2.5 py-2 border border-blue-200 bg-blue-50/50 space-y-1.5 ${canMark ? "" : "opacity-50"}`}>
                              <p className="text-[11px] font-semibold text-blue-700">{tCal("excursion")}</p>
                              {myHomegroups.map((g) =>
                                canMark ? (
                                  <Link
                                    key={g.id}
                                    href={`/${locale}/teacher/attendance/mark?groupId=${g.id}&period=1&date=${dateStr}&excursion=1`}
                                    className="flex items-center gap-1 text-xs font-semibold text-blue-900 hover:underline"
                                  >
                                    {g.name}
                                    {excursionMarked.has(`${dateStr}:${g.id}`) ? (
                                      <CheckCircle2 className="w-3 h-3 text-blue-600" />
                                    ) : (
                                      <ClipboardList className="w-3 h-3 text-blue-500" />
                                    )}
                                  </Link>
                                ) : (
                                  <p key={g.id} className="text-xs font-semibold text-blue-800">{g.name}</p>
                                ),
                              )}
                              {canMark && (
                                <HomegroupPicker
                                  locale={locale}
                                  period={1}
                                  date={dateStr}
                                  groups={homegroupOptions}
                                  excludeIds={myHomegroups.map((g) => g.id)}
                                  kind="excursion"
                                  compact
                                />
                              )}
                            </div>
                          </Wrap>
                        );
                      }
                      // Any other period: the normal schedule is suspended
                      return <Wrap key={cellKey} className="px-2 py-2 align-top bg-blue-50/10" />;
                    }

                    if (isHoliday) {
                      return (
                        <Wrap key={cellKey} className="px-2 py-2 align-top bg-red-50/30">
                          {slot && (
                            <div className="rounded-lg px-3 py-2.5 border border-red-100 bg-red-50/40 opacity-40">
                              <p className="text-xs font-semibold leading-snug text-slate-400">{slot.course.name}</p>
                              <p className="mt-0.5 text-xs text-slate-400">{slot.group.name}</p>
                            </div>
                          )}
                        </Wrap>
                      );
                    }

                    // A substitution/study-hall assigned to me this date+period
                    // Plan entries carry the lesson's stored period, not the shown row.
                    const assignment = !slot ? subAssignments.get(`${dateStr}:${dbPeriod}`) : undefined;
                    if (assignment) {
                      const coverDone = assignment.slotId ? markedSet.has(`${assignment.slotId}::${dateStr}`) : false;
                      return (
                        <Wrap key={cellKey} className={`px-2 py-2 align-top ${isToday && isCurrentWeek ? "bg-emerald-50/30" : ""}`}>
                          {canMark ? (
                            <Link
                              href={`/${locale}/teacher/attendance/mark?groupId=${assignment.groupId}&period=${dbPeriod}&date=${dateStr}`}
                              className="group block"
                            >
                              <div className="rounded-lg px-3 py-2.5 border border-sky-200 bg-sky-50 group-hover:border-sky-400">
                                <p className="text-xs font-semibold leading-snug text-slate-900">
                                  {assignment.courseName ?? assignment.groupName}
                                </p>
                                <p className="mt-0.5 text-xs text-sky-600 font-medium">
                                  {assignment.isHall ? "Φ/δι" : t("substitutionBadge")} · {assignment.groupName}
                                </p>
                                {assignment.newRoom && (
                                  <p className="text-xs text-slate-400">Room {assignment.newRoom}</p>
                                )}
                                <div className="mt-1.5 flex items-center gap-1">
                                  {coverDone ? (
                                    <><CheckCircle2 className="w-3 h-3 text-sky-600" /><span className="text-xs font-medium text-sky-600">{t("done")}</span></>
                                  ) : (
                                    <><ClipboardList className="w-3 h-3 text-sky-500" /><span className="text-xs font-medium text-sky-600">{t("mark")}</span></>
                                  )}
                                </div>
                              </div>
                            </Link>
                          ) : (
                            <div className="rounded-lg px-3 py-2.5 border border-sky-100 bg-sky-50/40">
                              <p className="text-xs font-semibold leading-snug text-slate-700">
                                {assignment.courseName ?? assignment.groupName}
                              </p>
                              <p className="mt-0.5 text-xs text-sky-500">
                                {assignment.isHall ? "Φ/δι" : t("substitutionBadge")} · {assignment.groupName}
                              </p>
                            </div>
                          )}
                        </Wrap>
                      );
                    }

                    // My own lesson, but I'm absent and it's covered/released today.
                    const absentCovered = slot ? absentOverrides.has(`${dateStr}:${dbPeriod}`) : false;
                    if (slot && absentCovered) {
                      return (
                        <Wrap
                          key={cellKey}
                          className={`px-2 py-2 align-top ${isToday && isCurrentWeek ? "bg-emerald-50/30" : ""}`}
                        >
                          <div className="rounded-lg px-3 py-2.5 border border-slate-200 bg-slate-50 opacity-70">
                            <p className="text-xs font-semibold leading-snug text-slate-400 line-through">{slot.course.name}</p>
                            <p className="mt-0.5 text-xs text-slate-400">{slot.group.name}</p>
                            <p className="mt-1 text-[11px] font-medium text-amber-600">{t("absentCovered")}</p>
                          </div>
                        </Wrap>
                      );
                    }

                    const cellContent = slot ? (
                      <div
                        className={`rounded-lg px-3 py-2.5 ${
                          canMark
                            ? marked
                              ? "border border-emerald-200 bg-emerald-50"
                              : isToday
                              ? "border border-emerald-300 bg-emerald-50 group-hover:border-emerald-400"
                              : "border border-amber-100 bg-amber-50/60 group-hover:border-amber-300"
                            : "border border-slate-100 bg-slate-50 opacity-40"
                        }`}
                      >
                        <p className="text-xs font-semibold leading-snug text-slate-900">{slot.course.name}</p>
                        <p className="mt-0.5 text-xs text-slate-500">{slot.group.name}</p>
                        {slot.room && <p className="text-xs text-slate-400">Room {slot.room}</p>}
                        {canMark && marked && (
                          <div className="mt-1.5 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            <span className="text-xs font-medium text-emerald-600">{t("done")}</span>
                          </div>
                        )}
                        {canMark && !marked && (
                          <div className="mt-1.5 flex items-center gap-1">
                            <ClipboardList className={`w-3 h-3 ${isToday ? "text-emerald-500" : "text-amber-500"}`} />
                            <span className={`text-xs font-medium ${isToday ? "text-emerald-600" : "text-amber-600"}`}>
                              {isToday ? t("mark") : t("fillIn")}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : unavailable.has(`${dow}:${dbPeriod}`) && !isMeeting ? (
                      <p className="px-3 py-2.5 text-xs italic text-slate-400">{t("unavailablePeriod")}</p>
                    ) : null;

                    return (
                      <Wrap
                        key={cellKey}
                        className={`px-2 py-2 align-top ${isToday && isCurrentWeek ? "bg-emerald-50/30" : ""}`}
                      >
                        {slot && canMark ? (
                          <Link
                            href={`/${locale}/teacher/attendance/mark?groupId=${slot.groupId}&period=${slot.period}&date=${dateStr}`}
                            className="group block"
                          >
                            {cellContent}
                          </Link>
                        ) : (
                          cellContent
                        )}
                      </Wrap>
                    );
                  };
                  // Classes I covered ad hoc in this period, stacked under my own
                  const covers = isDayExcursion || isHoliday ? [] : adHoc.get(`${dateStr}:${dbPeriod}`) ?? [];
                  const renderCover = (c: AdHocCover) => (
                    <div key={`cover-${c.slotId}`} className="px-2 py-2">
                      <Link
                        href={`/${locale}/teacher/attendance/mark?period=${c.period}&date=${dateStr}&claimGroupId=${c.groupId}`}
                        className="group block"
                      >
                        <div className={c.addedCourseName
                          ? "rounded-lg px-3 py-2.5 border border-emerald-200 bg-emerald-50 group-hover:border-emerald-400"
                          : "rounded-lg px-3 py-2.5 border border-amber-200 bg-amber-50 group-hover:border-amber-400"}>
                          <p className="text-xs font-semibold leading-snug text-slate-900">{c.addedCourseName ?? c.courseName}</p>
                          <p className={c.addedCourseName ? "mt-0.5 text-xs text-emerald-700 font-medium" : "mt-0.5 text-xs text-amber-700 font-medium"}>
                            {c.addedCourseName ? t("claimOwnLesson") : t("claimBadge")} · {c.groupName}
                          </p>
                          <p className="text-[11px] text-slate-500">{t("insteadOf", { name: c.teacherName })}</p>
                          <div className="mt-1.5 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-amber-600" />
                            <span className="text-xs font-medium text-amber-700">{t("done")}</span>
                          </div>
                        </div>
                      </Link>
                    </div>
                  );
                  if ((cellSlots.length > 1 || covers.length > 0) && !isDayExcursion) {
                    const hasPlanCover = cellSlots.length === 0 && subAssignments.has(`${dateStr}:${dbPeriod}`);
                    return (
                      <td key={dow} className={`align-top p-0 ${isToday && isCurrentWeek ? "bg-emerald-50/30" : ""}`}>
                        {cellSlots.map((s) => renderCell(s, "div", s.id))}
                        {hasPlanCover && renderCell(undefined, "div", "plan")}
                        {covers.map(renderCover)}
                      </td>
                    );
                  }
                  return renderCell(cellSlots[0], "td", dow);
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
