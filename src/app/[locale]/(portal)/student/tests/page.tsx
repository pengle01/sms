import { db } from "@/server/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/server/auth";
import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CalendarCheck, Search } from "lucide-react";
import { utcMidnight, fmtDisplayDate } from "@/lib/dates";
import { getTranslations } from "next-intl/server";
import { periodLabel } from "@/lib/periods";
import { matchesSearch, suggestionList } from "@/lib/textSearch";
import { SuggestInput } from "@/components/SuggestInput";
import { gradeColorClass } from "@/lib/grades";
import { getSpecialDaysInRange, isHolidayType } from "@/lib/calendar";
import { byDay, closedDays, monthBounds, monthParam, monthWeeks, parseMonth, shiftMonth } from "@/lib/testCalendar";
import { TestsCalendar, TestsViewToggle } from "@/components/tests/TestsCalendar";

const gradeColor = (v: number) => `${gradeColorClass(v)} font-bold`;

export default async function StudentTestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string; view?: string; month?: string }>;
}) {
  const { locale } = await params;
  const { q, view: viewParam, month: monthRaw } = await searchParams;
  const view = viewParam === "calendar" ? "calendar" : "list";
  const query = (q ?? "").trim();
  const session = await getServerSession(authOptions);
  if (!session) redirect(`/${locale}/login/student`);

  const student = await db.studentProfile.findUnique({
    where: { userId: session.user.id },
    include: {
      subjectGroups: { select: { groupId: true } },
    },
  });
  if (!student) redirect(`/${locale}/login/student`);

  const t = await getTranslations("myTests");
  const tShared = await getTranslations("tests");

  const allGroupIds = [
    ...new Set([
      ...(student.groupId ? [student.groupId] : []),
      ...student.subjectGroups.map((sg) => sg.groupId),
    ]),
  ];

  const today = utcMidnight();

  const [tests, gradeRows] = await Promise.all([
    allGroupIds.length > 0
      ? db.testSchedule.findMany({
          where: { groupId: { in: allGroupIds } },
          include: { course: { select: { name: true } }, group: { select: { name: true } } },
          orderBy: [{ date: "asc" }, { period: "asc" }],
        })
      : Promise.resolve([]),
    db.testGrade.findMany({
      where: { studentId: student.id },
      select: { testScheduleId: true, value: true, notes: true },
    }),
  ]);

  const gradeMap = new Map(gradeRows.map((g) => [g.testScheduleId, g]));

  const suggestions = suggestionList(tests.map((row) => row.course.name));
  const visible = tests.filter((row) => matchesSearch(row.course.name, query));
  const upcoming = visible.filter((t) => t.date >= today);
  // Past tests newest-first — the latest marks on top
  const past = visible.filter((t) => t.date < today).reverse();

  const DOW = tShared.raw("dow") as string[];
  const formatDate = (d: Date) => `${DOW[d.getUTCDay()]} ${fmtDisplayDate(d)}`;
  const fmtPeriod = (period: number, periodCount: number) =>
    periodCount > 1
      ? `${periodLabel(period, locale)}–${period + periodCount - 1}`
      : periodLabel(period, locale);

  const TypeBadge = ({ type }: { type: "BIG" | "SMALL" }) => (
    <Badge
      variant="outline"
      className={
        type === "BIG"
          ? "text-xs bg-slate-800 text-white border-slate-800"
          : "text-xs bg-slate-100 text-slate-600 border-slate-200"
      }
    >
      {type === "BIG" ? t("typeBig") : t("typeSmall")}
    </Badge>
  );

  const UpcomingTable = ({ rows }: { rows: typeof tests }) => (
    <Card>
      <CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[460px]">
          <thead>
            <tr className="border-b border-slate-100">
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colDate")}</th>
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colSubject")}</th>
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colPeriod")}</th>
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colType")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {rows.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50">
                <td className="px-5 py-3 font-medium text-slate-900">{formatDate(row.date)}</td>
                <td className="px-5 py-3 text-slate-700">{row.course.name}</td>
                <td className="px-5 py-3 text-xs text-slate-400">{fmtPeriod(row.period, row.periodCount)}</td>
                <td className="px-5 py-3"><TypeBadge type={row.type} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );

  const PastTable = ({ rows }: { rows: typeof tests }) => (
    <Card>
      <CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[520px]">
          <thead>
            <tr className="border-b border-slate-100">
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colDate")}</th>
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colSubject")}</th>
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colPeriod")}</th>
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colType")}</th>
              <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("colGrade")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {rows.map((row) => {
              const graded = gradeMap.get(row.id);
              const grade = graded?.value;
              const remark = graded?.notes;
              return (
                <tr key={row.id} className="hover:bg-slate-50">
                  <td className="px-5 py-3 font-medium text-slate-900">{formatDate(row.date)}</td>
                  <td className="px-5 py-3 text-slate-700">{row.course.name}</td>
                  <td className="px-5 py-3 text-xs text-slate-400">{fmtPeriod(row.period, row.periodCount)}</td>
                  <td className="px-5 py-3"><TypeBadge type={row.type} /></td>
                  <td className="px-5 py-3">
                    {grade != null ? (
                      <span className={`text-base ${gradeColor(Number(grade))}`}>
                        {Number(grade).toFixed(1)}
                      </span>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                    {remark && (
                      <p className="mt-1 max-w-xs text-xs text-slate-500 whitespace-pre-wrap">{remark}</p>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );

  // «Ημερολόγιο»: the month's tests on a school-day grid; the search applies too.
  const href = (o: { view?: string; month?: string | null }) => {
    const sp = new URLSearchParams();
    if (query) sp.set("q", query);
    const v = o.view ?? view;
    if (v === "calendar") sp.set("view", "calendar");
    const m = o.month === undefined ? (v === "calendar" ? monthRaw : null) : o.month;
    if (m) sp.set("month", m);
    const qs = sp.toString();
    return qs ? `?${qs}` : "?";
  };
  let calendar: React.ReactNode = null;
  if (view === "calendar") {
    const ym = parseMonth(monthRaw, today);
    const { from, to } = monthBounds(ym);
    const specials = await getSpecialDaysInRange(from, to);
    calendar = (
      <TestsCalendar
        weeks={monthWeeks(ym)}
        monthLabel={from.toLocaleDateString(locale === "el" ? "el-GR" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}
        prevHref={href({ month: monthParam(shiftMonth(ym, -1)) })}
        nextHref={href({ month: monthParam(shiftMonth(ym, 1)) })}
        todayIso={today.toISOString().slice(0, 10)}
        closed={closedDays(specials.filter((s) => isHolidayType(s.type)), from, to)}
        entries={byDay(
          visible
            .filter((r) => r.date >= from && r.date <= to)
            .map((r) => ({
              id: r.id,
              date: r.date,
              title: r.course.name,
              period: fmtPeriod(r.period, r.periodCount),
              type: r.type,
            })),
          (e) => e.date,
        )}
        dayNames={DOW.slice(1, 6)}
        labels={{
          prev: tShared("calPrev"),
          next: tShared("calNext"),
          holiday: tShared("calHoliday"),
          big: tShared("typeBigShort"),
          small: tShared("typeSmallShort"),
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-2xl font-bold text-slate-900">{t("title")}</h2>
        <TestsViewToggle
          view={view}
          listHref={href({ view: "list", month: null })}
          calendarHref={href({ view: "calendar" })}
          labels={{ list: tShared("viewList"), calendar: tShared("viewCalendar") }}
        />
      </div>

      {/* Subject search */}
      <form method="GET" className="flex gap-2 flex-wrap">
        {view === "calendar" && <input type="hidden" name="view" value="calendar" />}
        {view === "calendar" && monthRaw && <input type="hidden" name="month" value={monthRaw} />}
        <div className="relative flex-1 min-w-48 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <SuggestInput
            name="q"
            defaultValue={query}
            placeholder={t("searchCourse")}
            suggestions={suggestions}
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
      </form>

      {view === "calendar" ? calendar : <>
      {upcoming.length === 0 && past.length === 0 && (
        <div className="flex flex-col items-center justify-center py-24 text-slate-400">
          <CalendarCheck className="w-12 h-12 mb-3 opacity-30" />
          <p>{query ? t("noResults") : t("noUpcoming")}</p>
        </div>
      )}

      {upcoming.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("upcoming")}</p>
          <UpcomingTable rows={upcoming} />
        </div>
      )}

      {past.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("past")}</p>
          <PastTable rows={past} />
        </div>
      )}
      </>}
    </div>
  );
}
