import { getTranslations } from "next-intl/server";
import { Clock } from "lucide-react";
import { fmtDisplayDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { StudentElectives } from "@/server/electives";
import { SubmittedActions } from "./SubmittedActions";

/**
 * The student's details, the window and (once submitted) the print link.
 * Without `printHref` the link is left out: the open form shows it by «Υποβολή».
 */
export async function ElectivesOverview({ data, printHref }: { data: StudentElectives; printHref?: string }) {
  const t = await getTranslations("electives");
  const { config, state, declaration } = data;
  const badge = {
    open: "bg-emerald-50 text-emerald-700 border-emerald-200",
    closed: "bg-slate-100 text-slate-600 border-slate-200",
    notOpen: "bg-slate-100 text-slate-600 border-slate-200",
  }[state];

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold", badge)}>
          <Clock className="h-3.5 w-3.5" />
          {t(`state.${state}`)}
        </span>
        {config.deadline && (
          <span className="text-sm text-slate-600">
            {t("deadline", { date: fmtDisplayDate(config.deadline + "T00:00:00.000Z") })}
          </span>
        )}
      </div>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div><dt className="inline text-slate-500">{t("fieldName")}: </dt><dd className="inline font-medium text-slate-900">{data.student.name}</dd></div>
        <div><dt className="inline text-slate-500">{t("fieldRegistry")}: </dt><dd className="inline font-medium text-slate-900">{data.student.registry}</dd></div>
        <div><dt className="inline text-slate-500">{t("fieldGroup")}: </dt><dd className="inline font-medium text-slate-900">{data.student.group || "—"}</dd></div>
        <div>
          <dt className="inline text-slate-500">{t("fieldSpec")}: </dt>
          <dd className="inline font-medium text-slate-900">
            {data.spec ? `${data.spec} (${data.specGroup}) · ${t("limit", { n: data.limit })}` : "—"}
          </dd>
        </div>
      </dl>
      {declaration && printHref && (
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
          <SubmittedActions submittedAt={declaration.submittedAt} submittedBy={declaration.submittedBy} printHref={printHref} />
        </div>
      )}
    </div>
  );
}
