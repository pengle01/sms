import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { guardianAccess } from "@/server/guardianAccess";
import { loadStudentElectives } from "@/server/electives";
import { ElectivesOverview } from "@/components/electives/ElectivesOverview";
import { DeclarationSummary } from "@/components/electives/DeclarationSummary";

/** A parent's read-only view of their child's elective declaration. Not for chaperones. */
export default async function ChildElectivesPage({
  params,
}: {
  params: Promise<{ locale: string; studentId: string }>;
}) {
  const { locale, studentId } = await params;
  const { home, studentIds } = await guardianAccess(locale);
  if (home.endsWith("/chaperone/students") || !studentIds.has(studentId)) redirect(home);

  const [t, tNav, data] = await Promise.all([
    getTranslations("electives"),
    getTranslations("nav"),
    loadStudentElectives(studentId),
  ]);
  if (!data) redirect(home);

  return (
    <div className="space-y-5">
      <div>
        <Link href={home} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="w-4 h-4" />
          {tNav("children")}
        </Link>
        <h2 className="mt-2 text-2xl font-bold text-slate-900">{data.student.name}</h2>
        <p className="text-slate-500 text-sm mt-1">
          {data.config.schoolYear ? t("subtitleYear", { year: data.config.schoolYear }) : t("subtitle")}
        </p>
      </div>
      <ElectivesOverview data={data} printHref={`/${locale}/parent/children/${studentId}/electives/print`} />
      {data.declaration ? (
        <DeclarationSummary main={data.declaration.main} alt={data.declaration.alt} limit={data.limit} />
      ) : (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
          {data.state === "open" ? t("parentNotYet") : t("closedNone")}
        </p>
      )}
    </div>
  );
}
