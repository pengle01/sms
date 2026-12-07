import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Presentation } from "lucide-react";
import { cn } from "@/lib/utils";
import { catalogueSpecs, coursesForSpec } from "@/lib/electives";
import { demoElectives, electivesContext } from "@/server/electives";
import { ElectivesForm } from "./ElectivesForm";
import { ElectivesOverview } from "./ElectivesOverview";

/**
 * «Επίδειξη»: the student's own form for any κατεύθυνση with a sample student,
 * for presenting the process to a class. Nothing is saved, and it works before
 * the declaration opens. The calling page checks access (electivesDemoAccess).
 */
export async function ElectivesDemo({
  locale,
  basePath,
  spec: requested,
}: {
  locale: string;
  basePath: string;
  spec: string | undefined;
}) {
  const [t, ctx] = await Promise.all([getTranslations("electives"), electivesContext()]);
  const specs = catalogueSpecs(ctx.catalogue);
  const spec = specs.find((s) => s === requested);
  const data = spec ? demoElectives(ctx, spec) : null;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">{t("demoTitle")}</h2>
        <p className="mt-1 text-sm text-slate-500">
          {ctx.config.schoolYear ? t("subtitleYear", { year: ctx.config.schoolYear }) : t("subtitle")}
        </p>
      </div>

      <p className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-800">
        <Presentation className="h-4 w-4 flex-shrink-0" />
        {t("demoBanner")}
      </p>

      {specs.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
          {t("demoNoCatalogue")}
        </p>
      ) : (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{t("fieldSpec")}</p>
          <div className="flex flex-wrap gap-2">
            {specs.map((s) => (
              <Link
                key={s}
                href={`${basePath}?spec=${encodeURIComponent(s)}`}
                className={cn(
                  "inline-flex h-9 items-center rounded-xl border px-4 text-sm font-medium transition-colors",
                  s === spec
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:border-emerald-400 hover:text-emerald-700",
                )}
              >
                {s}
              </Link>
            ))}
          </div>
          {!spec && <p className="pt-2 text-sm text-slate-500">{t("demoPick")}</p>}
        </div>
      )}

      {spec && data && (
        <>
          <ElectivesOverview data={data} />
          <p className="text-sm text-slate-600">{t("intro", { limit: data.limit })}</p>
          {/* Keyed by κατεύθυνση: switching starts a fresh form. */}
          <ElectivesForm
            key={spec}
            courses={coursesForSpec(ctx.catalogue, spec).map((c) => ({
              id: c.id,
              name: c.name,
              category: c.category,
              periods: c.periods,
            }))}
            limit={data.limit}
            initialMain={[]}
            initialAlt={[]}
            demoPrintBase={`/${locale}/print/electives-demo?spec=${encodeURIComponent(spec)}`}
          />
        </>
      )}
    </div>
  );
}
