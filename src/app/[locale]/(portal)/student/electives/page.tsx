import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getActiveAuth } from "@/server/authz";
import { db } from "@/server/db";
import { loadStudentElectives } from "@/server/electives";
import { ElectivesDeclarationPage } from "@/components/electives/ElectivesDeclarationPage";

/** «Επιλεγόμενα»: a first-year student declares next year's electives. */
export default async function StudentElectivesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const auth = await getActiveAuth();
  if (!auth || auth.role !== "STUDENT") redirect(`/${locale}/login/student`);
  const me = await db.studentProfile.findUnique({ where: { userId: auth.userId }, select: { id: true } });
  if (!me) redirect(`/${locale}/login/student`);

  const [t, data] = await Promise.all([getTranslations("electives"), loadStudentElectives(me.id)]);
  if (!data) redirect(`/${locale}/student`);
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">{t("title")}</h2>
        <p className="text-slate-500 text-sm mt-1">
          {data.config.schoolYear ? t("subtitleYear", { year: data.config.schoolYear }) : t("subtitle")}
        </p>
      </div>

      <ElectivesDeclarationPage data={data} printHref={`/${locale}/student/electives/print`} notEligibleText={t("notEligible")} />
    </div>
  );
}
