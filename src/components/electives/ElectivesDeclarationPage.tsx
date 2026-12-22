import { getTranslations } from "next-intl/server";
import { coursesForSpec, currentIds } from "@/lib/electives";
import type { StudentElectives } from "@/server/electives";
import { DeclarationSummary } from "./DeclarationSummary";
import { ElectivesForm } from "./ElectivesForm";
import { ElectivesOverview } from "./ElectivesOverview";
import { SubmittedActions } from "./SubmittedActions";

/**
 * A first-year student's declaration: the form while it is open (pre-filled
 * with the current choice), otherwise what was submitted. The student's page
 * and their parent's (`studentProfileId`) are the same; whoever saves last sets it.
 */
export async function ElectivesDeclarationPage({
  data,
  printHref,
  studentProfileId = null,
  notEligibleText,
}: {
  data: StudentElectives;
  printHref: string;
  studentProfileId?: string | null;
  notEligibleText: string;
}) {
  const t = await getTranslations("electives");
  const { state, declaration, spec, eligible, catalogue, limit } = data;
  const canEdit = eligible && state === "open" && !!spec;
  const courses = canEdit ? coursesForSpec(catalogue, spec) : [];

  return (
    <>
      <ElectivesOverview data={data} printHref={canEdit ? undefined : printHref} />

      {canEdit ? (
        <>
          <p className="text-sm text-slate-600">{t("intro", { limit })}</p>
          {/* Pre-filled with the current declaration, keeping only courses still offered. */}
          <ElectivesForm
            courses={courses.map((c) => ({ id: c.id, name: c.name, category: c.category, periods: c.periods }))}
            limit={limit}
            initialMain={currentIds(declaration?.main ?? [], courses)}
            initialAlt={currentIds(declaration?.alt ?? [], courses)}
            studentProfileId={studentProfileId}
            submitted={
              declaration && (
                <SubmittedActions submittedAt={declaration.submittedAt} submittedBy={declaration.submittedBy} printHref={printHref} />
              )
            }
          />
        </>
      ) : declaration ? (
        <DeclarationSummary main={declaration.main} alt={declaration.alt} limit={limit} />
      ) : (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">
          {!eligible ? notEligibleText : state === "closed" ? t("closedNone") : t("notOpenYet")}
        </p>
      )}
    </>
  );
}
