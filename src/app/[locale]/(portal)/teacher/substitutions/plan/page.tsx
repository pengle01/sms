import { redirect } from "next/navigation";
import { DateInput } from "@/components/ui/date-input";
import Link from "next/link";
import { db } from "@/server/db";
import { getActiveAuth } from "@/server/authz";
import { getCoordinatorStaff } from "@/server/substitutions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { utcMidnight, localDateStr, fmtDisplayDate, fmtDisplayDateTime } from "@/lib/dates";
import { SCHOOL_ABSENCE_SOURCE, readImportMeta } from "@/lib/substitutionImport";
import { ImportCard } from "./ImportCard";
import { ConfirmRegenerate } from "./ConfirmRegenerate";
import { staffDisplayName } from "@/lib/staffName";
import { coverConflict, isPoolEligible, requestActiveOn, type CoverConflict } from "@/lib/substitutions";
import { dutyDowFor } from "@/lib/dutyRoster";
import { getHomegroupMeetingForDate } from "@/lib/calendar";
import { isLessonCancelled } from "@/lib/homegroupPeriod";
import { unavailableOn } from "@/server/unavailability";
import { effectiveStaffRole, isManagementRole } from "@/lib/staffRole";
import { ChevronLeft, Printer, Sparkles, CheckCircle2, Info, Trash2, FileUp } from "lucide-react";
import {
  generatePlanAction,
  finalizePlanAction,
  overrideSubstitute,
  deletePlanEntry,
  updateQuota,
} from "./actions";

const KIND_LABEL: Record<string, string> = {
  COVER: "Αναπλήρωση",
  SWAP: "Αλλαγή ώρας",
  STUDY_HALL: "Φ/δι εφημ ΒΔ",
  CHAPERONE_HALL: "Φ/δι Συνοδοί",
  RELEASE: "Αποχώρηση τμήματος",
  ROOM_CHANGE: "Αλλαγή αίθουσας",
  SUPPORT_MERGE: "Στήριξη → τάξη",
};

const CONFLICT_LABEL: Record<CoverConflict, string> = {
  away: "απουσιάζει",
  unavailable: "μη διαθέσιμος/η",
  lesson: "έχει μάθημα",
  cover: "έχει αναπλήρωση",
};

export default async function SubstitutionPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ date?: string; error?: string; finalized?: string; tab?: string }>;
}) {
  const { locale } = await params;
  const { date: dateParam, error, finalized, tab } = await searchParams;
  const auth = await getActiveAuth();
  if (!auth) redirect(`/${locale}/login/staff`);
  const coordinator = await getCoordinatorStaff(auth.userId);
  if (!coordinator) redirect(`/${locale}/teacher/substitutions`);

  const dateStr = dateParam ?? localDateStr();
  const date = utcMidnight(dateStr);

  const dow = dutyDowFor(date);
  const [plan, requests, allStaff, daySlots, meeting, unavailable] = await Promise.all([
    db.substitutionPlan.findUnique({
      where: { date },
      include: {
        entries: {
          include: {
            group: { select: { name: true } },
            absentStaff: { select: { scheduleName: true, user: { select: { name: true } } } },
            substituteStaff: { select: { scheduleName: true, user: { select: { name: true } } } },
            timetableSlot: { include: { course: { select: { name: true } } } },
          },
          orderBy: [{ kind: "asc" }, { period: "asc" }],
        },
      },
    }),
    db.substitutionRequest.findMany({
      where: {
        OR: [
          { startDate: date },
          { AND: [{ startDate: { lte: date } }, { endDate: { gte: date } }] },
        ],
      },
      include: { staff: { select: { scheduleName: true, user: { select: { name: true } } } } },
      orderBy: { createdAt: "asc" },
    }),
    db.staffProfile.findMany({
      where: { userId: { not: null }, user: { is: { isActive: true } } },
      select: { id: true, scheduleName: true, maxSubstitutions: true, plannedRole: true, user: { select: { name: true, role: true } } },
      orderBy: { scheduleName: "asc" },
    }),
    dow
      ? db.timetableSlot.findMany({ where: { dayOfWeek: dow, staffId: { not: null } }, select: { staffId: true, period: true } })
      : Promise.resolve([]),
    getHomegroupMeetingForDate(date),
    dow ? unavailableOn(dow) : Promise.resolve(new Set<string>()),
  ]);

  const isDraft = plan?.status === "DRAFT";
  const imported = plan?.source === SCHOOL_ABSENCE_SOURCE;
  const meta = imported ? readImportMeta(plan?.importMeta) : null;
  const entries = plan?.entries ?? [];
  const covers = entries.filter((e) => e.kind === "COVER" || e.kind === "SWAP");
  const studyHalls = entries.filter((e) => e.kind === "STUDY_HALL");
  const chaperoneHalls = entries.filter((e) => e.kind === "CHAPERONE_HALL");
  const releases = entries.filter((e) => e.kind === "RELEASE");
  const roomChanges = entries.filter((e) => e.kind === "ROOM_CHANGE");
  const supportMerges = entries.filter((e) => e.kind === "SUPPORT_MERGE");

  const eligibleOptions = allStaff.filter((s) =>
    isPoolEligible(
      s.scheduleName,
      s.maxSubstitutions,
      isManagementRole(effectiveStaffRole({ accountRole: s.user?.role, plannedRole: s.plannedRole, scheduleName: s.scheduleName })),
    )
  );

  // Who is free for each entry's period. The others can still be chosen, under
  // their own heading with the reason — the coordinator may have no one else.
  const away = new Map<string, number[]>();
  const addAway = (staffId: string, periods: number[]) => {
    const before = away.get(staffId);
    away.set(staffId, periods.length === 0 || before?.length === 0 ? [] : [...(before ?? []), ...periods]);
  };
  for (const r of requests) {
    if (r.type !== "ABSENCE" && r.type !== "EXEMPTION") continue;
    const req = {
      ...r,
      startDate: r.startDate.toISOString().slice(0, 10),
      endDate: r.endDate ? r.endDate.toISOString().slice(0, 10) : null,
    };
    if (requestActiveOn(req, date.toISOString().slice(0, 10))) addAway(r.staffId, r.periods);
  }
  for (const a of [...(meta?.absences ?? []), ...(meta?.exemptions ?? [])]) addAway(a.staffId, a.periods);
  const lessons = new Set(daySlots.filter((s) => !isLessonCancelled(s.period, meeting)).map((s) => `${s.staffId}:${s.period}`));
  const optionsFor = (entry: (typeof entries)[number]) => {
    const taken = new Set(covers.filter((c) => c.id !== entry.id).map((c) => `${c.substituteStaffId}:${c.period}`));
    const rows = eligibleOptions.map((s) => ({
      id: s.id,
      name: staffDisplayName(s, s.id),
      conflict:
        entry.period == null ? null : coverConflict(s.id, entry.period, { away, unavailable, lessons, covers: taken }),
    }));
    return { free: rows.filter((r) => !r.conflict), clashing: rows.filter((r) => r.conflict) };
  };

  const generateAction = generatePlanAction.bind(null, locale, dateStr);
  const finalizeAction = finalizePlanAction.bind(null, locale, dateStr);

  const sectionCard = (title: string, rows: typeof entries, renderActions: boolean) =>
    rows.length === 0 ? null : (
      <Card key={title}>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">
            {title} ({rows.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-50">
              {rows.map((e) => {
                const options = renderActions && isDraft ? optionsFor(e) : { free: [], clashing: [] };
                return (
                <tr key={e.id} className="align-top">
                  <td className="px-4 py-2.5 w-12 font-semibold text-slate-700 whitespace-nowrap">
                    {e.period != null ? `Π${e.period}` : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{e.group?.name ?? "—"}</td>
                  <td className="px-3 py-2.5 text-slate-500">
                    {e.absentStaff ? staffDisplayName(e.absentStaff) : "—"}
                    {e.timetableSlot?.course.name && (
                      <span className="block text-xs text-slate-400">{e.timetableSlot.course.name}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {e.substituteStaff ? (
                      <span className="font-medium text-slate-900">{staffDisplayName(e.substituteStaff)}</span>
                    ) : (
                      <span className="text-slate-400">{KIND_LABEL[e.kind]}</span>
                    )}
                    {e.newRoom && <span className="ml-2 text-xs text-slate-400">αίθ. {e.newRoom}</span>}
                    {e.note && <span className="block text-xs text-slate-400">{e.note}</span>}
                    {e.rankInfo && (
                      <span className="mt-0.5 flex items-start gap-1 text-xs text-sky-700">
                        <Info className="w-3 h-3 mt-0.5 flex-shrink-0" />
                        {e.rankInfo}
                      </span>
                    )}
                  </td>
                  {renderActions && isDraft && (
                    <td className="px-3 py-2.5 w-64">
                      <div className="flex items-center gap-1.5">
                        <form action={overrideSubstitute.bind(null, locale, dateStr, e.id)} className="flex items-center gap-1.5">
                          <select
                            name="staffId"
                            defaultValue={e.substituteStaffId ?? ""}
                            className="h-7 px-1.5 rounded-lg border border-slate-200 text-xs bg-white max-w-40 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          >
                            <option value="">Φ/δι εφημ ΒΔ</option>
                            <optgroup label="Διαθέσιμοι">
                              {options.free.map((o) => (
                                <option key={o.id} value={o.id}>{o.name}</option>
                              ))}
                            </optgroup>
                            {options.clashing.length > 0 && (
                              <optgroup label="Μη διαθέσιμοι">
                                {options.clashing.map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {`${o.name} — ${CONFLICT_LABEL[o.conflict!]}`}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                          <button type="submit" className="h-7 px-2 rounded-lg bg-slate-800 text-white text-xs font-medium hover:bg-slate-700">
                            ΟΚ
                          </button>
                        </form>
                        <form action={deletePlanEntry.bind(null, locale, dateStr, e.id)}>
                          <button type="submit" aria-label="Διαγραφή" className="h-7 w-7 flex items-center justify-center rounded-lg text-red-400 hover:bg-red-50">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      </div>
                    </td>
                  )}
                </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    );

  return (
    <div className="space-y-5">
      <div>
        <Link
          href={`/${locale}/teacher/substitutions`}
          className="inline-flex items-center gap-1 text-sm text-slate-400 hover:text-slate-600 mb-3"
        >
          <ChevronLeft className="w-4 h-4" />
          Αναπληρώσεις
        </Link>
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">Πλάνο Αναπληρώσεων</h2>
            <p className="text-slate-500 text-sm mt-1">
              {fmtDisplayDate(date)}
              {plan && (
                <Badge
                  variant="outline"
                  className={`ml-2 text-xs ${
                    plan.status === "FINAL"
                      ? "bg-green-50 text-green-700 border-green-200"
                      : "bg-amber-50 text-amber-700 border-amber-200"
                  }`}
                >
                  {plan.status === "FINAL" ? "Οριστικό" : "Πρόχειρο"}
                </Badge>
              )}
            </p>
          </div>
          {plan && (
            <Link
              href={`/${locale}/teacher/substitutions/plan/${dateStr}/print`}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              <Printer className="w-4 h-4" />
              Εκτύπωση
            </Link>
          )}
        </div>
      </div>

      {imported && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-sky-800 flex items-center gap-2">
          <FileUp className="w-4 h-4 flex-shrink-0" />
          Εισήχθη από SchoolAbsence
          {meta?.exportedAt && ` · εξαγωγή ${fmtDisplayDateTime(new Date(meta.exportedAt))}`}
        </div>
      )}

      <ImportCard locale={locale} />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {error === "weekend" ? "Σαββατοκύριακο — δεν υπάρχει πρόγραμμα." : "Κάτι πήγε στραβά."}
        </div>
      )}
      {finalized && (
        <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700">
          Το πλάνο οριστικοποιήθηκε — οι αναπληρωτές ειδοποιήθηκαν και τα προγράμματα ενημερώθηκαν.
        </div>
      )}

      {/* Controls */}
      <div className="flex items-end gap-3 flex-wrap">
        <form method="GET" className="flex items-end gap-2">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Ημερομηνία</label>
            <DateInput
              name="date"
              defaultValue={dateStr}
              className="h-9 px-3 rounded-lg border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
          <button type="submit" className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-600 hover:bg-slate-50">
            Μετάβαση
          </button>
        </form>
        {imported ? (
          <ConfirmRegenerate action={generateAction} />
        ) : (
          <form action={generateAction}>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700"
            >
              <Sparkles className="w-4 h-4" />
              {plan ? "Επαναδημιουργία" : "Δημιουργία πλάνου"}
            </button>
          </form>
        )}
        {isDraft && (
          <form action={finalizeAction}>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-800 text-white text-sm font-semibold hover:bg-slate-700"
            >
              <CheckCircle2 className="w-4 h-4" />
              Οριστικοποίηση
            </button>
          </form>
        )}
      </div>

      {/* Requests for the day */}
      {requests.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Αιτήματα ημέρας ({requests.length})</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-slate-50">
            {requests.map((r) => (
              <div key={r.id} className="py-2 text-sm flex items-center gap-2 flex-wrap">
                <span className="font-medium text-slate-800">{staffDisplayName(r.staff)}</span>
                <Badge variant="outline" className="text-xs">
                  {r.type === "ABSENCE" ? "Απουσία" : r.type === "EXEMPTION" ? "Εξαίρεση" : "Αλλαγή αίθουσας"}
                </Badge>
                {r.periods.length > 0 && <span className="text-xs text-slate-500">Π: {r.periods.join(", ")}</span>}
                {r.endDate && (
                  <span className="text-xs text-slate-500">
                    έως {fmtDisplayDate(r.endDate)}
                  </span>
                )}
                <span className="text-xs text-slate-400">
                  {r.reason}
                  {r.reasonDetails && ` — ${r.reasonDetails}`}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {!plan && (
        <p className="text-sm text-slate-400">
          Δεν έχει δημιουργηθεί πλάνο για αυτή την ημερομηνία.
        </p>
      )}

      {sectionCard("Α. Αναπληρώσεις", covers, true)}
      {sectionCard("Φ/δι εφημερεύοντος ΒΔ", studyHalls, true)}
      {sectionCard("Φ/δι Συνοδοί", chaperoneHalls, false)}
      {sectionCard("Β. Τμήματα που αποχωρούν", releases, false)}
      {sectionCard("Γ. Αλλαγές αίθουσας", roomChanges, false)}
      {sectionCard("Στήριξη", supportMerges, false)}

      {meta && (meta.absences.length > 0 || meta.exemptions.length > 0) && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Δ. Απουσίες εκπαιδευτικών ({meta.absences.length})</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-slate-50">
            {meta.absences.map((a) => (
              <div key={a.staffId} className="py-2 text-sm flex items-center gap-2 flex-wrap">
                <span className="font-medium text-slate-800">{a.teacher}</span>
                {a.periods.length > 0 && <span className="text-xs text-slate-500">Π: {a.periods.join(", ")}</span>}
                <span className="text-xs text-slate-400">{a.reason}</span>
              </div>
            ))}
            {meta.exemptions.map((a) => (
              <div key={`ex-${a.staffId}`} className="py-2 text-sm flex items-center gap-2 flex-wrap">
                <span className="font-medium text-slate-800">{a.teacher}</span>
                <Badge variant="outline" className="text-xs">Εξαίρεση</Badge>
                {a.periods.length > 0 && <span className="text-xs text-slate-500">Π: {a.periods.join(", ")}</span>}
                <span className="text-xs text-slate-400">{a.reason}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {meta && meta.duty.length > 0 && (
        <Card className="border-amber-200">
          <CardHeader className="pb-2">
            <CardTitle className="text-base text-amber-800">Εφημερίες χωρίς κάλυψη ({meta.duty.length})</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-slate-50">
            {meta.duty.map((d, i) => (
              <div key={i} className="py-2 text-sm">
                <span className="font-medium text-slate-800">{d.teacher}</span>
                <span className="block text-xs text-slate-500">{d.message}</span>
              </div>
            ))}
            <p className="pt-2 text-xs text-slate-400">
              Με την οριστικοποίηση ειδοποιούνται οι εφημερεύοντες βοηθοί της ημέρας.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Quotas */}
      <details open={tab === "quotas"}>
        <summary className="cursor-pointer text-sm font-semibold text-slate-600 select-none">
          Ποσοστώσεις αναπληρώσεων (max ανά εκπαιδευτικό)
        </summary>
        <Card className="mt-2 max-w-xl">
          <CardContent className="p-0 max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <tbody className="divide-y divide-slate-50">
                {allStaff.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2 text-slate-700">{staffDisplayName(s, s.id)}</td>
                    <td className="px-4 py-2 w-40">
                      <form action={updateQuota.bind(null, locale, s.id)} className="flex items-center gap-1.5">
                        <input
                          type="number"
                          name="max"
                          min={0}
                          defaultValue={s.maxSubstitutions ?? ""}
                          placeholder="∞"
                          className="w-16 h-7 px-2 rounded-lg border border-slate-200 text-xs text-center bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                        <button type="submit" className="h-7 px-2 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50">
                          ΟΚ
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </details>
    </div>
  );
}
