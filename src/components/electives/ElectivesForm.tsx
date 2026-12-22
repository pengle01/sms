"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { CATEGORY_LABEL, canAdd, groupByCategory, type ElectiveCategory } from "@/lib/electives";
import { SubmittedActions } from "./SubmittedActions";
import { submitElectives } from "./electives-actions";

type Course = { id: string; name: string; category: string; periods: number };
type ListKey = "main" | "alt";

/**
 * The student's two lists, «Επιλογή» and «Εναλλακτική»: each must add up to
 * exactly the κατεύθυνση's limit (a course that would overshoot can't be
 * added). Shown only while the declaration is open; outside it the page
 * shows the stored declaration instead (DeclarationSummary).
 */
export function ElectivesForm({
  courses,
  limit,
  initialMain,
  initialAlt,
  submitted,
  demoPrintBase,
  studentProfileId = null,
}: {
  courses: Course[];
  limit: number;
  initialMain: string[];
  initialAlt: string[];
  /** Print link and submission time, shown beside the submit button. */
  submitted?: ReactNode;
  /**
   * Demonstration mode: submitting saves nothing and only offers the printout,
   * at this URL (ending in a query string) with the choices added.
   */
  demoPrintBase?: string;
  /** A parent submitting for this child; a student submits their own (null). */
  studentProfileId?: string | null;
}) {
  const t = useTranslations("electives");
  const router = useRouter();
  const [lists, setLists] = useState<Record<ListKey, string[]>>({ main: initialMain, alt: initialAlt });
  const [demo, setDemo] = useState<{ at: Date; printHref: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const byId = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const total = (k: ListKey) => lists[k].reduce((s, id) => s + (byId.get(id)?.periods ?? 0), 0);
  const groups = groupByCategory(courses);

  const toggle = (k: ListKey, c: Course) =>
    setLists((cur) => {
      const list = cur[k];
      if (list.includes(c.id)) return { ...cur, [k]: list.filter((id) => id !== c.id) };
      const sum = list.reduce((s, id) => s + (byId.get(id)?.periods ?? 0), 0);
      return canAdd(sum, c.periods, limit) ? { ...cur, [k]: [...list, c.id] } : cur;
    });

  const LISTS: { key: ListKey; label: string; title: string }[] = [
    { key: "main", label: t("pickMain"), title: t("listMain") },
    { key: "alt", label: t("pickAlt"), title: t("listAlt") },
  ];

  const missing = LISTS.flatMap(({ key, title }) => {
    const sum = total(key);
    if (lists[key].length === 0) return [t("missingEmpty", { list: title })];
    if (sum !== limit) return [t("missingTotal", { list: title, limit, total: sum })];
    return [];
  });

  function submit() {
    if (demoPrintBase) {
      setDemo({ at: new Date(), printHref: `${demoPrintBase}&main=${lists.main.join(",")}&alt=${lists.alt.join(",")}` });
      toast.success(t("submitted"));
      return;
    }
    startTransition(async () => {
      const res = await submitElectives(studentProfileId, lists.main, lists.alt);
      if (res.ok) {
        toast.success(t("submitted"));
        router.refresh();
      } else {
        toast.error(t(`error.${res.error}`));
      }
    });
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
        {groups.map((g) => (
          <div key={g.category} className="p-4 space-y-1">
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-700 pb-1">
              {t("category", { name: CATEGORY_LABEL[g.category as ElectiveCategory] ?? g.category })}
            </p>
            {g.courses.map((c) => {
              const chosen = lists.main.includes(c.id) || lists.alt.includes(c.id);
              return (
                <div
                  key={c.id}
                  className={cn(
                    "flex flex-wrap items-center gap-2 rounded-lg px-2 py-2",
                    chosen ? "bg-emerald-50" : "hover:bg-slate-50",
                  )}
                >
                  <span className="flex-1 min-w-48 text-sm text-slate-900">
                    <span className="mr-2 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
                      {c.category}
                    </span>
                    <span className={cn(c.periods === 1 && "font-bold")}>{c.name}</span>
                  </span>
                  <span className="w-14 text-right text-xs tabular-nums text-slate-500">{t("periods", { n: c.periods })}</span>
                  {LISTS.map(({ key, label }) => {
                    const on = lists[key].includes(c.id);
                    const blocked = !on && !canAdd(total(key), c.periods, limit);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={on}
                        disabled={blocked}
                        onClick={() => toggle(key, c)}
                        className={cn(
                          "h-8 rounded-lg border px-3 text-xs font-medium transition-colors",
                          on
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-slate-200 bg-white text-slate-600 hover:border-emerald-400",
                          "disabled:cursor-not-allowed disabled:opacity-40",
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* Summary: both lists with their running totals */}
      <div className="grid gap-4 md:grid-cols-2">
        {LISTS.map(({ key, title }) => {
          const sum = total(key);
          const exact = sum === limit;
          return (
            <div key={key} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <p className="font-semibold text-slate-900">{title}</p>
              {lists[key].length === 0 ? (
                <p className="text-sm text-slate-400">{t("noneChosen")}</p>
              ) : (
                <ol className="list-decimal pl-5 text-sm text-slate-700 space-y-0.5">
                  {lists[key].map((id) => {
                    const c = byId.get(id);
                    return c ? <li key={id}><span className={cn(c.periods === 1 && "font-bold")}>{c.name}</span> <span className="text-slate-400">({t("periods", { n: c.periods })})</span></li> : null;
                  })}
                </ol>
              )}
              <p
                className={cn(
                  "rounded-lg px-3 py-1.5 text-sm font-medium",
                  exact ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700",
                )}
              >
                {t("total", { total: sum, limit })}
                {exact ? " ✓" : sum < limit ? ` · ${t("left", { n: limit - sum })}` : ""}
              </p>
            </div>
          );
        })}
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={submit}
            disabled={pending || missing.length > 0}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("submit")}
          </button>
          <button
            type="button"
            onClick={() => {
              setLists({ main: [], alt: [] });
              setDemo(null);
            }}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-600 hover:bg-slate-50"
          >
            <RotateCcw className="h-4 w-4" />
            {t("clear")}
          </button>
          {submitted}
          {demo && <SubmittedActions submittedAt={demo.at} printHref={demo.printHref} newTab />}
        </div>
        <p className={cn("text-sm", missing.length ? "text-amber-700" : "text-emerald-700")}>
          {missing.length ? t("missing", { items: missing.join(" · ") }) : t("ready")}
        </p>
      </div>
    </div>
  );
}
