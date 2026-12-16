import { db } from "@/server/db";
import { getActiveAuth } from "@/server/authz";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChevronLeft, PenLine, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { utcMidnight, fmtDisplayDate } from "@/lib/dates";
import { canManageSpecialEdRegister } from "@/lib/specialEd";
import { splitTranscriberNeeds, testPeriods, transcriberLoads, transcriberTestLine } from "@/lib/transcribers";
import { getSchoolYear } from "@/lib/schoolConfig";
import { listTranscriberNeeds, listTranscribers, listTranscriptions, type TranscriberNeedRow } from "@/server/transcribers";
import { AssignTranscriber } from "./AssignTranscriber";
import { TranscriberListUpload } from "./TranscriberListUpload";

// «Μεταγραφείς»: every upcoming test sat by a student entitled to a
// transcriber (διευκόλυνση 7), with the teacher picked to write it — or the
// pick still to make, from the listed teachers free in the test's period(s).
// The deputy responsible for special education (headmaster/admin as fallback).
export default async function TranscribersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const auth = await getActiveAuth();
  if (!auth) redirect(`/${locale}/login/staff`);
  const staff = await db.staffProfile.findUnique({
    where: { userId: auth.userId },
    select: { specialEducation: true },
  });
  if (!canManageSpecialEdRegister(auth.roles, !!staff?.specialEducation)) redirect(`/${locale}/teacher/special-ed`);

  const t = await getTranslations("transcribers");
  const tTests = await getTranslations("tests");
  const DOW = tTests.raw("dow") as string[];

  const today = utcMidnight();
  const year = await getSchoolYear();
  const [needs, list, transcriptions] = await Promise.all([
    listTranscriberNeeds(today),
    listTranscribers(),
    listTranscriptions(year.yearStart, year.yearEnd),
  ]);
  const { pending, assigned } = splitTranscriberNeeds(needs);

  // This school year's count per teacher: everyone on the list, plus anyone who
  // has left it but was given a transcription. Busiest first.
  const loads = transcriberLoads(transcriptions, today);
  const listed = new Set(list.map((s) => s.id));
  const loadRows = [
    ...list.map((s) => ({ staffId: s.id, name: s.scheduleName ?? s.user?.name ?? "", listPeriods: s.transcriberPeriods, onList: true })),
    ...[...loads].filter(([id]) => !listed.has(id)).map(([id, l]) => ({ staffId: id, name: l.items[0]!.staffName, listPeriods: null, onList: false })),
  ]
    .map((r) => ({ ...r, load: loads.get(r.staffId) }))
    .sort((a, b) => (b.load?.total ?? 0) - (a.load?.total ?? 0) || a.name.localeCompare(b.name, "el"));

  const periodsLabel = (n: TranscriberNeedRow) => {
    const p = testPeriods(n.period, n.periodCount);
    return p.length > 1 ? `Π${p[0]}–${p[p.length - 1]}` : `Π${p[0]}`;
  };

  const table = (rows: TranscriberNeedRow[]) => (
    <Card>
      <CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm min-w-[820px]">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold text-slate-400 uppercase tracking-wide">
              <th className="px-4 py-3">{t("colDate")}</th>
              <th className="px-4 py-3">{t("colTest")}</th>
              <th className="px-4 py-3">{t("colStudent")}</th>
              <th className="px-4 py-3">{t("colTranscriber")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((n) => (
              <tr key={`${n.testId}:${n.studentId}`} className="border-b border-slate-50 last:border-0 align-top">
                <td className="px-4 py-3 whitespace-nowrap">
                  <span className="font-medium text-slate-900">
                    {DOW[n.date.getUTCDay()]} {fmtDisplayDate(n.date)}
                  </span>
                  <span className="block text-xs text-slate-400">{periodsLabel(n)}</span>
                </td>
                <td className="px-4 py-3">
                  <span className="text-slate-800">{n.courseName}</span>
                  <span className="block text-xs text-slate-500">
                    {n.groupName} · {n.teacherName} · {n.type === "BIG" ? tTests("typeBig") : tTests("typeSmall")}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className="font-medium text-slate-900">{n.studentName}</span>
                  {n.homegroup && <span className="block text-xs text-slate-400">{n.homegroup}</span>}
                </td>
                <td className="px-4 py-3">
                  {n.assignment && (
                    <p className="mb-1.5 flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{n.assignment.name}</span>
                      {n.assignment.room && (
                        <span className="text-xs text-slate-500 font-mono">{t("inRoom", { room: n.assignment.room })}</span>
                      )}
                      {n.assignment.roomTaken && (
                        <Badge variant="outline" className="text-xs bg-amber-50 text-amber-700 border-amber-200">
                          <AlertTriangle className="w-3 h-3 mr-1" />
                          {t("roomTaken")}
                        </Badge>
                      )}
                      {n.assignment.busy && (
                        <Badge variant="outline" className="text-xs bg-amber-50 text-amber-700 border-amber-200">
                          <AlertTriangle className="w-3 h-3 mr-1" />
                          {t(`busy_${n.assignment.busy}`)}
                        </Badge>
                      )}
                    </p>
                  )}
                  <AssignTranscriber
                    testId={n.testId}
                    studentId={n.studentId}
                    options={n.options.map((o) => ({ ...o, assigned: loads.get(o.staffId)?.total ?? 0 }))}
                    rooms={n.rooms}
                    current={n.assignment?.staffId}
                    currentRoom={n.assignment?.room}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/${locale}/teacher/special-ed`}
          className="inline-flex items-center gap-1 text-sm text-slate-400 hover:text-slate-600 mb-3"
        >
          <ChevronLeft className="w-4 h-4" />
          {t("back")}
        </Link>
        <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <PenLine className="w-6 h-6 text-sky-600" />
          {t("title")}
        </h2>
        <p className="text-slate-500 text-sm mt-1">{t("intro")}</p>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">
          {t("pending", { count: pending.length })}
        </p>
        {pending.length > 0 ? table(pending) : <p className="text-sm text-slate-400">{t("nonePending")}</p>}
      </div>

      {assigned.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">
            {t("assigned", { count: assigned.length })}
          </p>
          {table(assigned)}
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("listTitle", { count: list.length })}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <TranscriberListUpload />
          {list.length === 0 && <p className="text-sm text-slate-400">{t("listEmpty")}</p>}
          {loadRows.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs text-slate-500">{t("loadHint", { count: transcriptions.length })}</p>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-sm min-w-[640px]">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold text-slate-400 uppercase tracking-wide">
                      <th className="px-4 py-2.5">{t("colTranscriber")}</th>
                      <th className="px-4 py-2.5 text-right">{t("colTotal")}</th>
                      <th className="px-4 py-2.5 text-right">{t("colPeriods")}</th>
                      <th className="px-4 py-2.5 text-right">{t("colDone")}</th>
                      <th className="px-4 py-2.5 text-right">{t("colUpcoming")}</th>
                      <th className="px-4 py-2.5 text-right">{t("colListPeriods")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {loadRows.map(({ staffId, name, listPeriods, onList, load }) => (
                      <tr key={staffId} className="align-top">
                        <td className="px-4 py-2">
                          {load ? (
                            <details>
                              <summary className="cursor-pointer font-medium text-slate-900">
                                {name}
                                {!onList && <span className="ml-2 text-xs font-normal text-slate-400">{t("offList")}</span>}
                              </summary>
                              <ul className="mt-1.5 mb-1 space-y-0.5 pl-4 text-xs text-slate-600">
                                {load.items.map((i) => (
                                  <li key={i.id} className={i.date < today ? "text-slate-400" : undefined}>
                                    {transcriberTestLine({ ...i, dateLabel: fmtDisplayDate(i.date) })} · {i.studentName}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          ) : (
                            <span className="text-slate-600">{name}</span>
                          )}
                        </td>
                        <td className={`px-4 py-2 text-right tabular-nums ${load ? "font-semibold text-slate-900" : "text-slate-300"}`}>
                          {load?.total ?? 0}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-slate-600">{load?.periods ?? "—"}</td>
                        <td className="px-4 py-2 text-right tabular-nums text-slate-600">{load?.done ?? "—"}</td>
                        <td className="px-4 py-2 text-right tabular-nums text-slate-600">{load?.upcoming ?? "—"}</td>
                        <td className="px-4 py-2 text-right tabular-nums text-slate-400">{listPeriods ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
