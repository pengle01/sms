import { getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";
import type { ChosenCourse } from "@/lib/electives";

/** A stored declaration's two lists with their totals (read-only). */
export async function DeclarationSummary({
  main,
  alt,
  limit,
}: {
  main: ChosenCourse[];
  alt: ChosenCourse[];
  limit: number;
}) {
  const t = await getTranslations("electives");
  const lists = [
    { key: "main", title: t("listMain"), items: main },
    { key: "alt", title: t("listAlt"), items: alt },
  ];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {lists.map((l) => {
        const sum = l.items.reduce((s, c) => s + c.periods, 0);
        return (
          <div key={l.key} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
            <p className="font-semibold text-slate-900">{l.title}</p>
            <ol className="list-decimal pl-5 text-sm text-slate-700 space-y-0.5">
              {l.items.map((c, i) => (
                <li key={`${c.courseId}-${i}`}>
                  <span className={cn(c.periods === 1 && "font-bold")}>{c.name}</span> <span className="text-slate-400">({t("periods", { n: c.periods })})</span>
                </li>
              ))}
            </ol>
            <p
              className={cn(
                "rounded-lg px-3 py-1.5 text-sm font-medium",
                sum === limit ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700",
              )}
            >
              {t("total", { total: sum, limit })}
            </p>
          </div>
        );
      })}
    </div>
  );
}
