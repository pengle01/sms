import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/server/auth";
import { db } from "@/server/db";
import type { Role } from "@/generated/prisma/client";
import { getNow, utcMidnight, fmtDisplayDate } from "@/lib/dates";
import { profileIncomplete } from "@/lib/profile";
import { getSpecialDayForDate, getOnDutyDeputies, getHomegroupMeetingForDate, isHolidayType } from "@/lib/calendar";
import { myDutyDays, type MyDutyPost } from "@/lib/breakDuty";
import { rowsForDay, storedPeriodAt, isMeetingRow, isLessonCancelled } from "@/lib/homegroupPeriod";
import { getHomegroupOptions, ownHomegroups } from "@/server/homegroupPeriod";
import { getPeriodsPerDay } from "@/lib/schoolConfig";
import { HomegroupPicker } from "@/components/attendance/HomegroupPicker";
import { getDayOverrides } from "@/server/substitutions";
import { myTranscriptions } from "@/server/transcribers";
import { unavailableWeek } from "@/server/unavailability";
import { staffDisplayName } from "@/lib/staffName";
import { testPeriods } from "@/lib/transcribers";
import { loadAdHocCovers } from "@/server/adHocCovers";
import type { AdHocCover } from "@/lib/coverMarked";
import { getAnnouncementsForDay } from "@/server/announcements";
import { AnnouncementsCard } from "@/components/announcements/AnnouncementsCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, AlertCircle, CalendarRange, ShieldCheck, Megaphone } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { groupByPeriod } from "@/lib/periods";
import { coverMarkedKeys, markedKey } from "@/lib/coverMarked";
import { REGISTER_SELECT, isRegisterRow } from "@/lib/exitPermit";
import { getTranslations } from "next-intl/server";
import { visitHourText } from "@/components/visits/VisitList";
import { RefreshAfterAttendance } from "@/components/attendance/RefreshAfterAttendance";

function resolveFirstName(...candidates: (string | null | undefined)[]): string {
  for (const raw of candidates) {
    if (!raw) continue;
    if (raw.includes("@")) continue; // skip email-looking values
    const first = raw.trim().split(/\s+/)[0];
    if (first) return first;
  }
  // last resort: use the local part of the first email-looking candidate
  for (const raw of candidates) {
    if (raw?.includes("@")) return raw.split("@")[0]!;
  }
  return "";
}

export default async function TeacherDashboardPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const session = await getServerSession(authOptions);
  if (!session) redirect(`/${locale}/login/staff`);

  const t = await getTranslations("dashboard");

  const staff = await db.staffProfile.findUnique({
    where: { userId: session.user.id },
    include: {
      homeroomGroups: { select: { id: true, name: true } },
      homeroomHeadGroups: { select: { id: true, name: true } },
      user: { select: { name: true, nameEl: true, firstName: true, lastName: true } },
    },
  });
  if (!staff && (session.user.role as Role) === "TEACHER") redirect(`/${locale}/teacher/setup`);
  // Staff must complete their profile on first sign-in — keep the completion
  // form forced until name, phone, department AND ΠΜΠ are all filled.
  // (Portal-wide enforcement lives in <ProfileGuard/>; this redirect just
  // lands first-time sign-ins on the right page.)
  if (
    staff &&
    profileIncomplete({
      pmp: staff.pmp,
      phone: staff.phone,
      department: staff.department,
      firstName: staff.user?.firstName ?? null,
      lastName: staff.user?.lastName ?? null,
    })
  ) {
    redirect(`/${locale}/teacher/profile?required=1`);
  }

  const now = getNow();
  const todayDow = now.getDay();
  const isWeekend = todayDow === 0 || todayDow === 6;
  const today = utcMidnight();

  const todaySpecialDay = !isWeekend ? await getSpecialDayForDate(today) : null;
  const isTodayExcursion = todaySpecialDay === "EXCURSION";

  // «Υπευθυνότητα Τμήματος» today: inserted (Εμβόλιμη) or replacing a period.
  const meeting = !isWeekend ? await getHomegroupMeetingForDate(today) : null;
  const myHomegroups = ownHomegroups(staff);

  const [allSlots, markedRaw, meetingMarkedRows, excursionMarkedRows, todayActivitiesRaw, homegroupOptions] = await Promise.all([
    staff
      ? db.timetableSlot.findMany({
          where: { staffId: staff.id },
          include: { course: true, group: true },
          orderBy: [{ dayOfWeek: "asc" }, { period: "asc" }],
        })
      : Promise.resolve([]),
    staff && !isWeekend && !isTodayExcursion
      ? db.attendance.findMany({
          where: { date: today, timetableSlot: { staffId: staff.id } },
          select: { timetableSlotId: true, ...REGISTER_SELECT },
        })
      : Promise.resolve([]),
    meeting && myHomegroups.length > 0
      ? db.attendance.findMany({
          where: { intercalaryGroupId: { in: myHomegroups.map((g) => g.id) }, intercalaryPeriod: { in: meeting.periods }, date: today },
          select: { intercalaryGroupId: true, intercalaryPeriod: true },
          distinct: ["intercalaryGroupId", "intercalaryPeriod"],
        })
      : Promise.resolve([]),
    // Excursion day: P1 homegroup registers already taken, per own homegroup
    isTodayExcursion && myHomegroups.length > 0
      ? db.attendance.findMany({
          where: { intercalaryGroupId: { in: myHomegroups.map((g) => g.id) }, intercalaryPeriod: 1, date: today },
          select: { intercalaryGroupId: true },
          distinct: ["intercalaryGroupId"],
        })
      : Promise.resolve([]),
    // Today's activities, with each participant's group memberships — so we can
    // surface only the ones whose students this teacher actually teaches today.
    staff && !isWeekend
      ? db.activity.findMany({
          where: { date: today },
          include: {
            participants: {
              include: {
                student: {
                  include: {
                    user: { select: { name: true } },
                    group: { select: { id: true, name: true } },
                    subjectGroups: { select: { groupId: true } },
                  },
                },
              },
            },
          },
          orderBy: { startPeriod: "asc" },
        })
      : Promise.resolve([]),
    // The picker: on a homegroup-period day for teachers without a homegroup;
    // on an excursion day for everyone (cover another homegroup ad hoc).
    isTodayExcursion || (meeting && myHomegroups.length === 0) ? getHomegroupOptions() : Promise.resolve([]),
  ]);

  const todaySlots = allSlots.filter((s) => s.dayOfWeek === todayDow);
  const unavailable = await unavailableWeek(staff?.scheduleName);
  // A permit's pre-marked absence is not the register — only a real one ticks the lesson.
  const markedSlotIds = new Set(markedRaw.filter((r) => isRegisterRow(r)).map((r) => r.timetableSlotId));

  // Substitution overrides for today (finalized plan only): lessons I cover
  // and my own lessons that are covered/released. Study-hall groups are NOT
  // injected into anyone's schedule — headteachers get a dedicated card
  // listing every group per period that needs attendance taken.
  const overrides = staff && !isWeekend ? await getDayOverrides(today) : null;
  const coverByPeriod = new Map<number, NonNullable<typeof overrides>["entries"][number]>();
  const absentByPeriod = new Map<number, NonNullable<typeof overrides>["entries"][number]>();
  if (overrides && staff) {
    for (const e of overrides.forSubstitute(staff.id)) {
      if (e.period != null) coverByPeriod.set(e.period, e);
    }
    for (const e of overrides.forAbsent(staff.id)) {
      if (e.period != null) absentByPeriod.set(e.period, e);
    }
  }
  // Covers are saved under the absent teacher's slot — check those for today.
  const coverSlotIds = [...coverByPeriod.values()].flatMap((e) => (e.timetableSlotId ? [e.timetableSlotId] : []));
  const coverMarked = coverMarkedKeys(
    coverSlotIds.length > 0
      ? await db.attendance.findMany({
          where: { date: today, timetableSlotId: { in: coverSlotIds } },
          select: { timetableSlotId: true, date: true, ...REGISTER_SELECT },
        }).then((rows) => rows.filter((r) => isRegisterRow(r)))
      : [],
  );
  // Classes I covered ad hoc today («Αναπλήρωση τμήματος»)
  const todayIso = today.toISOString().slice(0, 10);
  const adHoc = staff && !isWeekend && !isTodayExcursion ? await loadAdHocCovers(staff.id, today, today) : new Map<string, AdHocCover[]>();
  const meetingMarked = new Set(meetingMarkedRows.map((r) => `${r.intercalaryPeriod}:${r.intercalaryGroupId}`)); // per homegroup period
  const excursionMarked = new Set(excursionMarkedRows.map((r) => r.intercalaryGroupId));

  // Every period of the school day (Settings → periods per day), not just up
  // to the teacher's last lesson; plus the homegroup period when inserted.
  const periodsConfig = await getPeriodsPerDay();
  const dayLength = Math.max(periodsConfig[todayDow] ?? 7, ...todaySlots.map((s) => s.period));
  const maxPeriod = isWeekend ? 0 : rowsForDay(dayLength, meeting);

  const slotsByPeriod = groupByPeriod(todaySlots);

  // Today's activities relevant to me: those with a participant I teach today
  // (in any group I have a lesson with today). Each shows my affected students.
  const teacherTodayGroupIds = new Set(todaySlots.map((s) => s.groupId));
  const relevantActivities = todayActivitiesRaw
    .map((a) => ({
      id: a.id,
      name: a.name,
      startPeriod: a.startPeriod,
      endPeriod: a.endPeriod,
      location: a.location,
      affected: a.participants.filter((p) => {
        const ids = [p.student.groupId, ...p.student.subjectGroups.map((sg) => sg.groupId)].filter(
          Boolean
        ) as string[];
        return ids.some((gid) => teacherTodayGroupIds.has(gid));
      }),
    }))
    .filter((r) => r.affected.length > 0);

  const dateLabel = fmtDisplayDate(now);

  // On-duty deputies for today + active announcements (pushed by management;
  // composed under Ειδοποιήσεις, shown read-only here).
  const [onDuty, announcements, upcomingTranscriptions, dutyAssignments] = await Promise.all([
    isWeekend ? Promise.resolve([]) : getOnDutyDeputies(today),
    getAnnouncementsForDay(today),
    // Tests I write at a student's dictation («μεταγραφέας»), today onwards
    staff && !isWeekend ? myTranscriptions(staff.id, today) : Promise.resolve([]),
    // «Η εφημερία μου» — this teacher's break-duty posts from the duty programme
    staff
      ? db.dutyPostAssignment.findMany({
          select: { dayOfWeek: true, staffProfileId: true, teacherName: true, post: { select: { code: true, name: true, order: true } } },
        })
      : Promise.resolve([]),
  ]);
  // Today's transcriptions sit in the day's schedule like a substitution, one
  // row per period of the test; ticked once I saved that student's register.
  const todayTranscriptions = upcomingTranscriptions.filter((a) => a.test.date.getTime() === today.getTime());
  const transcriptionsByPeriod = new Map<number, typeof todayTranscriptions>();
  for (const a of todayTranscriptions) {
    for (const p of testPeriods(a.test.period, a.test.periodCount)) {
      transcriptionsByPeriod.set(p, [...(transcriptionsByPeriod.get(p) ?? []), a]);
    }
  }
  // The room the class itself sits the test in, per group and period.
  const classRooms = new Map(
    todayTranscriptions.length > 0
      ? (
          await db.timetableSlot.findMany({
            where: {
              dayOfWeek: todayDow,
              groupId: { in: todayTranscriptions.map((a) => a.test.groupId) },
              period: { in: [...transcriptionsByPeriod.keys()] },
            },
            select: { groupId: true, period: true, room: true },
          })
        ).map((r) => [`${r.groupId}:${r.period}`, r.room] as const)
      : [],
  );
  const transcriptionMarked = new Set(
    staff && todayTranscriptions.length > 0
      ? (
          await db.attendance.findMany({
            where: {
              date: today,
              staffId: staff.id,
              transcriberMarked: true,
              studentId: { in: todayTranscriptions.map((a) => a.studentId) },
            },
            select: { studentId: true, timetableSlot: { select: { period: true } } },
          })
        ).map((r) => `${r.studentId}:${r.timetableSlot?.period}`)
      : [],
  );
  const dutyDays = staff ? myDutyDays(dutyAssignments, { id: staff.id, scheduleName: staff.scheduleName }) : new Map<number, MyDutyPost[]>();
  // No break duty on a weekend or a day the school is closed.
  const dutyToday = !isWeekend && !isHolidayType(todaySpecialDay) ? dutyDays.get(todayDow) ?? [] : [];
  const dowNames = t.raw("dowFull") as string[];
  const tVisits = await getTranslations("visitHours");
  const myVisitHours = staff
    ? await db.visitHour.findMany({
        where: { staffProfileId: staff.id },
        select: { slotText: true, dayOfWeek: true, period: true, startTime: true, endTime: true, byAppointment: true, phone: true },
        orderBy: { sortOrder: "asc" },
      })
    : [];
  const myVisitTexts = await Promise.all(myVisitHours.map(visitHourText));

  return (
    <div className="space-y-6">
      <RefreshAfterAttendance />
      <div>
        <h2 className="text-2xl font-bold text-slate-900">
          {t("welcome", { name: resolveFirstName(staff?.user?.nameEl, staff?.user?.name, session.user?.name) })}
        </h2>
        <p className="text-slate-500 mt-1">{dateLabel}</p>
      </div>

      <AnnouncementsCard announcements={announcements} />

      {/* «Πρόγραμμα επισκέψεων γονέων»: this teacher's own hour */}
      {myVisitHours.length > 0 && (
        <div
          className={`rounded-xl border px-5 py-3 ${
            myVisitHours.some((h) => h.dayOfWeek === todayDow)
              ? "border-emerald-300 bg-emerald-50"
              : "border-slate-200 bg-white"
          }`}
        >
          <p className="text-sm font-semibold text-slate-800">{tVisits("myHours")}</p>
          {myVisitHours.map((h, i) => (
            <p key={i} className="text-sm text-slate-700 mt-0.5">
              {myVisitTexts[i]}
              {h.dayOfWeek === todayDow && <span className="ml-2 text-xs font-medium text-emerald-700">{tVisits("today")}</span>}
            </p>
          ))}
        </div>
      )}

      {/* «Η εφημερία μου» — that they have break duty today, and where; otherwise the week's duty days */}
      {dutyToday.length > 0 ? (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 px-5 py-4 space-y-2">
          <p className="flex items-center gap-2 font-semibold text-amber-900">
            <Megaphone className="w-5 h-5" />
            {t("myDutyToday")}
          </p>
          <div className="flex flex-wrap gap-2">
            {dutyToday.map((p) => (
              <span key={p.code} className="rounded-lg bg-white border border-amber-200 px-2.5 py-1 text-sm text-amber-900">
                {/* The post's number in the duty programme («Α/Α»), then its place */}
                <span className="font-bold">{t("dutyPost", { code: p.code })}</span>
                <span className="mx-1.5 text-amber-400">·</span>
                {p.name}
              </span>
            ))}
          </div>
        </div>
      ) : dutyDays.size > 0 ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
          <Megaphone className="w-4 h-4 text-slate-400" />
          <span className="font-medium">{t("myDutyWeek")}</span>
          {[...dutyDays.entries()]
            .sort(([a], [b]) => a - b)
            .map(([dow, posts]) => (
              <span key={dow} className="rounded-md bg-slate-100 px-2 py-0.5">
                {dowNames[dow]} · {posts.map((p) => t("dutyPost", { code: p.code })).join(", ")}
              </span>
            ))}
        </p>
      ) : null}

      {allSlots.length === 0 ? (
        <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          {t("noTimetableSlots")}
        </div>
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">{t("todaySchedule")}</CardTitle>
              <Link
                href={`/${locale}/teacher/attendance/schedule`}
                className="text-xs font-medium text-emerald-600 hover:text-emerald-700"
              >
                {t("fullWeek")}
              </Link>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {isWeekend ? (
              <p className="px-5 py-6 text-sm text-slate-400">{t("noSchoolToday")}</p>
            ) : isTodayExcursion ? (
              <div className="divide-y divide-slate-50">
                {myHomegroups.length === 0 && (
                  <div className="flex items-center gap-3 px-5 py-4 text-sm text-blue-500">
                    <span>{t("excursion")}</span>
                  </div>
                )}
                {myHomegroups.map((g) => (
                  <Link
                    key={g.id}
                    href={`/${locale}/teacher/attendance/mark?groupId=${g.id}&period=1&excursion=1`}
                    className={`flex items-center gap-4 px-5 py-3 transition-colors hover:bg-blue-50/40 ${excursionMarked.has(g.id) ? "bg-blue-50/30" : ""}`}
                  >
                    <span className="w-5 flex-shrink-0 text-center text-sm font-bold text-blue-300">1</span>
                    <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-blue-900">{g.name}</span>
                      <span className="text-xs text-blue-400">{t("excursion")}</span>
                    </div>
                    {excursionMarked.has(g.id) ? (
                      <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-blue-500" />
                    ) : (
                      <span className="text-xs font-medium text-blue-600 flex-shrink-0">{t("markAttendance")}</span>
                    )}
                  </Link>
                ))}
                {/* Any other homegroup's P1 register, ad hoc (e.g. covering an absent colleague) */}
                <div className="px-5 py-3">
                  <HomegroupPicker
                    locale={locale}
                    period={1}
                    groups={homegroupOptions}
                    excludeIds={myHomegroups.map((g) => g.id)}
                    kind="excursion"
                  />
                </div>
              </div>
            ) : maxPeriod === 0 ? (
              <p className="px-5 py-6 text-sm text-slate-400">{t("noTimetableSlots")}</p>
            ) : (
              <div className="divide-y divide-slate-50">
                {Array.from({ length: maxPeriod }, (_, i) => i + 1).map((period) => {
                  // «Υπευθυνότητα Τμήματος»: own homegroups + any other via the picker
                  if (meeting && isMeetingRow(period, meeting)) {
                    return (
                      <div key={period} className="flex items-start gap-4 px-5 py-3 bg-purple-50/30">
                        <span className="w-5 flex-shrink-0 text-center text-sm font-bold text-purple-300 pt-1">
                          {period}
                        </span>
                        <div className="flex-1 min-w-0 space-y-2">
                          <p className="text-sm font-medium text-purple-900">{t("homegroupPeriod")}</p>
                          {myHomegroups.map((g) => (
                            <Link
                              key={g.id}
                              href={`/${locale}/teacher/attendance/mark?groupId=${g.id}&period=${period}&intercalary=1`}
                              className="flex items-center gap-2 rounded-lg border border-purple-200 bg-white px-3 py-2 hover:border-purple-400 transition-colors"
                            >
                              <span className="text-sm font-medium text-purple-900">{g.name}</span>
                              <span className="ml-auto">
                                {meetingMarked.has(`${period}:${g.id}`) ? (
                                  <CheckCircle2 className="w-4 h-4 text-purple-500" />
                                ) : (
                                  <span className="text-xs font-medium text-purple-600">{t("markAttendance")}</span>
                                )}
                              </span>
                            </Link>
                          ))}
                          {/* Teachers without a homegroup may take any homegroup's register */}
                          {myHomegroups.length === 0 && (
                            <HomegroupPicker locale={locale} period={period} groups={homegroupOptions} />
                          )}
                        </div>
                      </div>
                    );
                  }

                  // Lessons keep their timetable period; on an inserted day the
                  // rows after the meeting show the lesson one period earlier.
                  const dbPeriod = storedPeriodAt(period, meeting);
                  // Every lesson of this period (combined groups can share one),
                  // each on its own row.
                  const periodSlots = slotsByPeriod.get(dbPeriod) ?? [];
                  const covers = adHoc.get(`${todayIso}:${dbPeriod}`) ?? [];
                  const renderCover = (c: AdHocCover) => (
                    <Link
                      key={`cover-${c.slotId}`}
                      href={`/${locale}/teacher/attendance/mark?period=${c.period}&date=${todayIso}&claimGroupId=${c.groupId}`}
                      className="flex items-center gap-4 px-5 py-3 transition-colors bg-amber-50/40 hover:bg-amber-50"
                    >
                      <span className="w-5 flex-shrink-0 text-center text-sm font-bold text-amber-400">{period}</span>
                      <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-slate-900">{c.addedCourseName ?? c.courseName}</span>
                        <span className="text-sm text-slate-400">{c.groupName}</span>
                        {c.addedCourseName
                          ? <span className="text-xs font-semibold text-emerald-700">{t("claimOwnLesson")}</span>
                          : <span className="text-xs font-semibold text-amber-700">{t("claimBadge")}</span>}
                        <span className="text-xs text-slate-400">{t("insteadOf", { name: c.teacherName })}</span>
                      </div>
                      <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-500" />
                    </Link>
                  );
                  const renderRow = (slot: (typeof todaySlots)[number] | undefined, rowKey: string | number) => {
                    const marked = slot ? markedSlotIds.has(slot.id) : false;

                    // Replaced by the homegroup period: no lesson today
                    if (slot && isLessonCancelled(dbPeriod, meeting)) {
                      return (
                        <div key={rowKey} className="flex items-center gap-4 px-5 py-3 opacity-60">
                          <span className="w-5 flex-shrink-0 text-center text-sm font-semibold text-slate-300">
                            {period}
                          </span>
                          <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                            <span className="text-sm text-slate-500 line-through">{slot.course.name}</span>
                            <span className="text-sm text-slate-400">{slot.group.name}</span>
                            <span className="text-xs font-medium text-purple-600">{t("cancelledHomegroup")}</span>
                          </div>
                        </div>
                      );
                    }

                    // My own lesson is covered/released today (I am absent)
                    const absence = absentByPeriod.get(dbPeriod);
                    if (slot && absence) {
                      return (
                        <div key={rowKey} className="flex items-center gap-4 px-5 py-3 opacity-60">
                          <span className="w-5 flex-shrink-0 text-center text-sm font-semibold text-slate-300">
                            {period}
                          </span>
                          <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                            <span className="text-sm text-slate-500 line-through">{slot.course.name}</span>
                            <span className="text-sm text-slate-400">{slot.group.name}</span>
                            <span className="text-xs font-medium text-amber-600">{t("coveredToday")}</span>
                          </div>
                        </div>
                      );
                    }

                    // A substitution assigned to me today
                    const assigned = coverByPeriod.get(dbPeriod);
                    if (!slot && assigned?.groupId) {
                      const isHall = assigned.kind === "STUDY_HALL";
                      const coverDone = assigned.timetableSlotId
                        ? coverMarked.has(markedKey(assigned.timetableSlotId, today))
                        : false;
                      return (
                        <Link
                          key={rowKey}
                          href={`/${locale}/teacher/attendance/mark?groupId=${assigned.groupId}&period=${assigned.period}`}
                          className={`flex items-center gap-4 px-5 py-3 transition-colors hover:bg-sky-50 ${coverDone ? "bg-emerald-50/40" : "bg-sky-50/40"}`}
                        >
                          <span className="w-5 flex-shrink-0 text-center text-sm font-bold text-sky-400">
                            {period}
                          </span>
                          <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium text-slate-900">
                              {assigned.timetableSlot?.course.name ?? t("substitution")}
                            </span>
                            <span className="text-sm text-slate-400">{assigned.group?.name}</span>
                            <span className="text-xs font-semibold text-sky-600">
                              {isHall ? t("studyHall") : t("substitution")}
                            </span>
                            {assigned.newRoom && (
                              <span className="text-xs text-slate-400 font-mono">{t("room", { room: assigned.newRoom })}</span>
                            )}
                          </div>
                          {coverDone ? (
                            <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-500" />
                          ) : (
                            <span className="text-xs font-medium text-emerald-600 flex-shrink-0">
                              {t("markAttendance")}
                            </span>
                          )}
                        </Link>
                      );
                    }

                    if (!slot) {
                      // A free period I spent covering a class: the cover rows replace it
                      if (covers.length > 0) return null;
                      return (
                        <div key={rowKey} className="flex items-center gap-4 px-5 py-3">
                          <span className="w-5 flex-shrink-0 text-center text-sm font-semibold text-slate-200">
                            {period}
                          </span>
                          {unavailable.has(`${todayDow}:${dbPeriod}`) ? (
                            <span className="text-sm italic text-slate-400">{t("unavailablePeriod")}</span>
                          ) : (
                            <span className="text-sm italic text-slate-300">{t("freePeriod")}</span>
                          )}
                          {/* quiet entry to spontaneously cover a class this period */}
                          <Link
                            href={`/${locale}/teacher/attendance/mark?period=${dbPeriod}&claim=1`}
                            className="ml-auto text-xs text-slate-300 hover:text-emerald-600 transition-colors flex-shrink-0"
                          >
                            {t("claimCta")}
                          </Link>
                        </div>
                      );
                    }

                    return (
                      <Link
                        key={rowKey}
                        href={`/${locale}/teacher/attendance/mark?groupId=${slot.groupId}&period=${slot.period}`}
                        className={`flex items-center gap-4 px-5 py-3 transition-colors hover:bg-slate-50 ${marked ? "bg-emerald-50/40" : ""}`}
                      >
                        <span className="w-5 flex-shrink-0 text-center text-sm font-bold text-slate-400">
                          {period}
                        </span>
                        <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-slate-900">{slot.course.name}</span>
                          <span className="text-sm text-slate-400">{slot.group.name}</span>
                          {slot.room && (
                            <span className="text-xs text-slate-400 font-mono">{t("room", { room: slot.room })}</span>
                          )}
                        </div>
                        {marked ? (
                          <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-500" />
                        ) : (
                          <span className="text-xs font-medium text-emerald-600 flex-shrink-0">
                            {t("markAttendance")}
                          </span>
                        )}
                      </Link>
                    );
                  };
                  // Tests I transcribe this period replace the free row
                  const transcribing = transcriptionsByPeriod.get(dbPeriod) ?? [];
                  if (transcribing.length > 0) {
                    return (
                      <Fragment key={period}>
                        {periodSlots.map((s) => renderRow(s, `${period}-${s.id}`))}
                        {covers.map(renderCover)}
                        {transcribing.map((a) => {
                          const done = transcriptionMarked.has(`${a.studentId}:${dbPeriod}`);
                          return (
                            <Link
                              key={`transcription-${a.id}`}
                              href={`/${locale}/teacher/attendance/mark?transcription=${a.id}&period=${dbPeriod}`}
                              className={`flex items-center gap-4 px-5 py-3 transition-colors hover:bg-sky-50 ${done ? "bg-emerald-50/40" : "bg-sky-50/40"}`}
                            >
                              <span className="w-5 flex-shrink-0 text-center text-sm font-bold text-sky-400">{period}</span>
                              <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-medium text-slate-900">{a.test.course.name}</span>
                                <span className="text-sm text-slate-400">{a.test.group.name}</span>
                                <span className="text-xs font-semibold text-sky-600">{t("transcription")}</span>
                                <span className="text-sm text-slate-700">{a.student.user?.name}</span>
                                <span className="text-xs text-slate-500">{t("transcriptionTeacher", { teacher: staffDisplayName(a.test.staff) })}</span>
                                {a.room && <span className="text-xs text-slate-600 font-mono">{t("room", { room: a.room })}</span>}
                                {classRooms.get(`${a.test.groupId}:${dbPeriod}`) && (
                                  <span className="text-xs text-slate-400">
                                    {t("transcriptionClassRoom", { room: classRooms.get(`${a.test.groupId}:${dbPeriod}`)! })}
                                  </span>
                                )}
                              </div>
                              {done ? (
                                <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-500" />
                              ) : (
                                <span className="text-xs font-medium text-emerald-600 flex-shrink-0">{t("markAttendance")}</span>
                              )}
                            </Link>
                          );
                        })}
                      </Fragment>
                    );
                  }
                  if (periodSlots.length > 1 || covers.length > 0) {
                    return (
                      <Fragment key={period}>
                        {periodSlots.length > 1
                          ? periodSlots.map((s) => renderRow(s, `${period}-${s.id}`))
                          : renderRow(periodSlots[0], period)}
                        {covers.map(renderCover)}
                      </Fragment>
                    );
                  }
                  return renderRow(periodSlots[0], period);
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Today's activities affecting my students */}
      {relevantActivities.length > 0 && (
        <Card className="border-emerald-200 bg-emerald-50/40">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2 text-emerald-800">
              <CalendarRange className="w-4 h-4" />
              {t("activitiesToday")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0 divide-y divide-emerald-100">
            {relevantActivities.map((a) => (
              <Link
                key={a.id}
                href={`/${locale}/teacher/activities/${a.id}`}
                className="block px-5 py-3 hover:bg-emerald-50/60 transition-colors"
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-slate-900">{a.name}</span>
                  <span className="text-xs text-slate-500">
                    {a.startPeriod === a.endPeriod
                      ? `Περίοδος ${a.startPeriod}`
                      : `Περίοδοι ${a.startPeriod}–${a.endPeriod}`}
                  </span>
                  {a.location && <span className="text-xs text-slate-400">· {a.location}</span>}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {a.affected
                    .map((p) => `${p.student.user?.name}${p.student.group ? ` (${p.student.group.name})` : ""}`)
                    .join(", ")}
                </p>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Εφημερεύοντες Βοηθοί on duty today */}
      {!isWeekend && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-500" />
              {t("onDutyToday")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {onDuty.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {onDuty.map((d) => (
                  <Badge key={d.id} variant="secondary" className="text-sm">
                    {d.staffProfile.scheduleName ?? d.staffProfile.user?.name ?? "—"}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-400">{t("noDutyToday")}</p>
            )}
          </CardContent>
        </Card>
      )}

    </div>
  );
}
