import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Download, FileSpreadsheet, Presentation } from "lucide-react";
import { getSuperAdminAuth } from "@/server/authz";
import { db } from "@/server/db";
import { electivesContext, eligibleStudents } from "@/server/electives";
import { CATEGORY_LABEL, groupByCategory, type ElectiveCategory } from "@/lib/electives";
import { percentOf } from "@/lib/accountStats";
import { fmtDisplayDate } from "@/lib/dates";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { CatalogueUpload, ElectivesOpenControls, ElectivesSettingsForm } from "./ElectivesAdminControls";

/** «Επιλεγόμενα»: the admin's side of the first-year elective declaration. */
export default async function AdminElectivesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const auth = await getSuperAdminAuth();
  if (!auth) redirect(`/${locale}/login/staff`);

  const [t, ctx] = await Promise.all([getTranslations("electivesAdmin"), electivesContext()]);
  const { config, state, catalogue } = ctx;
  const [students, declared] = await Promise.all([
    eligibleStudents(catalogue),
    db.electiveDeclaration.findMany({ select: { studentId: true } }),
  ]);
  const done = new Set(declared.map((d) => d.studentId));
  const pending = students.filter((s) => !done.has(s.id));

  // Progress per κατεύθυνση.
  const bySpec = new Map<string, { total: number; done: number }>();
  for (const s of students) {
    const cur = bySpec.get(s.spec) ?? { total: 0, done: 0 };
    cur.total++;
    if (done.has(s.id)) cur.done++;
    bySpec.set(s.spec, cur);
  }
  const specs = [...bySpec.entries()].sort(([a], [b]) => a.localeCompare(b, "el"));
  const stateClass = {
    open: "bg-emerald-50 text-emerald-700 border-emerald-200",
    closed: "bg-slate-100 text-slate-600 border-slate-200",
    notOpen: "bg-slate-100 text-slate-600 border-slate-200",
  }[state];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">{t("title")}</h2>
          <p className="mt-1 text-sm text-slate-500">{t("intro")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/${locale}/admin/electives/demo`}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Presentation className="h-4 w-4" />
            {t("demo")}
          </Link>
          <a
            href={`/${locale}/admin/electives/export`}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-4 w-4" />
            {t("export")}
          </a>
        </div>
      </div>

      {/* Window: state + open/close + reminder */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            {t("windowTitle")}
            <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-semibold", stateClass)}>
              {t(`state_${state}`)}
            </span>
            {config.open && config.deadline && (
              <span className="text-sm font-normal text-slate-500">
                {t("until", { date: fmtDisplayDate(config.deadline + "T00:00:00.000Z") })}
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <ElectivesOpenControls open={config.open} pending={state === "open" ? pending.length : 0} />
          <ElectivesSettingsForm config={config} />
        </CardContent>
      </Card>

      {/* Progress */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {t("progressTitle", { done: students.length - pending.length, total: students.length })}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {specs.length === 0 ? (
            <p className="text-sm text-slate-400">{t("noEligible")}</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {specs.map(([spec, p]) => (
                <div key={spec} className="rounded-lg border border-slate-100 bg-slate-50/60 px-3 py-2 space-y-1">
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-semibold text-slate-700">{spec}</span>
                    <span className="tabular-nums text-slate-900">
                      {p.done}/{p.total}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${percentOf(p.done, p.total)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
          {pending.length > 0 && (
            <details className="rounded-lg border border-slate-200">
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-slate-700">
                {t("pendingList", { count: pending.length })}
              </summary>
              <ul className="max-h-80 overflow-y-auto divide-y divide-slate-100 text-sm">
                {pending.map((s) => (
                  <li key={s.id} className="flex justify-between gap-3 px-3 py-1.5">
                    <span className="text-slate-800">{s.user?.name}</span>
                    <span className="text-slate-500">{s.group?.name}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>

      {/* Catalogue */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
            {t("catalogueTitle", { count: catalogue.length })}
            {catalogue.length > 0 && (
              <a
                href={`/${locale}/admin/electives/catalogue`}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 hover:text-emerald-800"
              >
                <Download className="h-4 w-4" />
                {t("downloadCatalogue")}
              </a>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <CatalogueUpload />
          {catalogue.length > 0 && (
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {groupByCategory(catalogue).map((g, gi) => (
                <div key={`${g.category}-${gi}`} className="p-3 space-y-1">
                  <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">
                    {CATEGORY_LABEL[g.category as ElectiveCategory] ?? g.category}
                  </p>
                  {g.courses.map((c) => (
                    <div key={c.id} className="flex flex-wrap items-baseline gap-x-3 text-sm">
                      <span className={cn("flex-1 min-w-48 text-slate-800", c.periods === 1 && "font-bold")}>{c.name}</span>
                      <span className="w-12 text-right tabular-nums text-slate-500">{c.periods} ώρ.</span>
                      <span className="w-full text-xs text-slate-400 sm:w-auto sm:min-w-64">{c.specs.join(", ")}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
