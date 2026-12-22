import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { guardianAccess } from "@/server/guardianAccess";
import { loadStudentElectives } from "@/server/electives";
import { ElectivesDeclarationPage } from "@/components/electives/ElectivesDeclarationPage";

/** A parent's page for their child's elective declaration: they choose too. Not for chaperones. */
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
        <Link href={`/${locale}/parent/electives`} className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
          <ArrowLeft className="w-4 h-4" />
          {tNav("electives")}
        </Link>
        <h2 className="mt-2 text-2xl font-bold text-slate-900">{data.student.name}</h2>
        <p className="text-slate-500 text-sm mt-1">
          {data.config.schoolYear ? t("subtitleYear", { year: data.config.schoolYear }) : t("subtitle")}
        </p>
      </div>
      <ElectivesDeclarationPage
        data={data}
        printHref={`/${locale}/parent/children/${studentId}/electives/print`}
        studentProfileId={studentId}
        notEligibleText={t("parentNotEligible")}
      />
    </div>
  );
}
