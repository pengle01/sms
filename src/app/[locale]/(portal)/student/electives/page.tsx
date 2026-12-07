import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getActiveAuth } from "@/server/authz";
import { db } from "@/server/db";
import { loadStudentElectives } from "@/server/electives";
import { coursesForSpec, currentIds } from "@/lib/electives";
import { ElectivesOverview } from "@/components/electives/ElectivesOverview";
import { ElectivesForm } from "@/components/electives/ElectivesForm";
import { DeclarationSummary } from "@/components/electives/DeclarationSummary";
import { SubmittedActions } from "@/components/electives/SubmittedActions";

/** «Επιλεγόμενα»: a first-year student declares next year's electives. */
export default async function StudentElectivesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const auth = await getActiveAuth();
  if (!auth || auth.role !== "STUDENT") redirect(`/${locale}/login/student`);
  const me = await db.studentProfile.findUnique({ where: { userId: auth.userId }, select: { id: true } });
  if (!me) redirect(`/${locale}/login/student`);

  const [t, data] = await Promise.all([getTranslations("electives"), loadStudentElectives(me.id)]);
  if (!data) redirect(`/${locale}/student`);
  const { state, declaration, spec, eligible, catalogue, limit } = data;

  const printHref = `/${locale}/student/electives/print`;
  const canEdit = eligible && state === "open" && !!spec;
  const courses = canEdit ? coursesForSpec(catalogue, spec) : [];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">{t("title")}</h2>
        <p className="text-slate-500 text-sm mt-1">
          {data.config.schoolYear ? t("subtitleYear", { year: data.config.schoolYear }) : t("subtitle")}
        </p>
      </div>

      <ElectivesOverview data={data} printHref={canEdit ? undefined : printHref} />

      {canEdit ? (
        <>
          <p className="text-sm text-slate-600">{t("intro", { limit })}</p>
          {/* Pre-filled with the earlier submission, keeping only courses still offered. */}
          <ElectivesForm
            courses={courses.map((c) => ({ id: c.id, name: c.name, category: c.category, periods: c.periods }))}
            limit={limit}
            initialMain={currentIds(declaration?.main ?? [], courses)}
            initialAlt={currentIds(declaration?.alt ?? [], courses)}
            submitted={declaration && <SubmittedActions submittedAt={declaration.submittedAt} printHref={printHref} />}
          />
        </>
      ) : declaration ? (
        <DeclarationSummary main={declaration.main} alt={declaration.alt} limit={limit} />
      ) : (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
          {!eligible ? t("notEligible") : state === "closed" ? t("closedNone") : t("notOpenYet")}
        </p>
      )}
    </div>
  );
}
