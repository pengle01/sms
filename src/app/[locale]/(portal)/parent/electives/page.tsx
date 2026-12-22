import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { db } from "@/server/db";
import { guardianAccess } from "@/server/guardianAccess";
import { electivesContext, electivesVisibleFor } from "@/server/electives";
import { fmtDisplayDate } from "@/lib/dates";

/** «Επιλεγόμενα»: the parent's first-year children; with one, straight to their declaration. */
export default async function ParentElectivesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { home, studentIds } = await guardianAccess(locale);
  if (home.endsWith("/chaperone/students")) redirect(home);
  const visible = [...(await electivesVisibleFor([...studentIds]))];
  if (visible.length === 1) redirect(`/${locale}/parent/children/${visible[0]}/electives`);

  const [t, ctx, children] = await Promise.all([
    getTranslations("electives"),
    electivesContext(),
    db.studentProfile.findMany({
      where: { id: { in: visible } },
      select: {
        id: true,
        user: { select: { name: true } },
        group: { select: { name: true } },
        electiveDeclaration: { select: { submittedAt: true } },
      },
      orderBy: { user: { name: "asc" } },
    }),
  ]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">{t("title")}</h2>
        <p className="mt-1 text-sm text-slate-500">
          {ctx.config.schoolYear ? t("subtitleYear", { year: ctx.config.schoolYear }) : t("subtitle")}
          {ctx.config.deadline && ` · ${t("deadline", { date: fmtDisplayDate(ctx.config.deadline + "T00:00:00.000Z") })}`}
        </p>
      </div>
      {children.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
          {t("parentNone")}
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {children.map((c) => (
            <li key={c.id}>
              <Link href={`/${locale}/parent/children/${c.id}/electives`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                <span className="flex-1 min-w-0">
                  <span className="block font-medium text-slate-900">{c.user?.name}</span>
                  <span className="text-xs text-slate-500">
                    {c.group?.name}
                    {" · "}
                    {c.electiveDeclaration ? t("childSubmitted", { date: fmtDisplayDate(c.electiveDeclaration.submittedAt) }) : t("childNotSubmitted")}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
