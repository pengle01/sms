import { redirect } from "next/navigation";
import { getSchoolName } from "@/lib/schoolConfig";
import { getNow } from "@/lib/dates";
import { catalogueSpecs, snapshotOf, validateDeclaration } from "@/lib/electives";
import { demoElectives, electivesContext, electivesDemoAccess } from "@/server/electives";
import { ElectivesPrint } from "@/components/electives/ElectivesPrint";

/**
 * The demonstration's printout, marked «ΔΕΙΓΜΑ». Nothing is stored, so the
 * choices come in the link; only a valid declaration is printed.
 */
export default async function ElectivesDemoPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ spec?: string; main?: string; alt?: string }>;
}) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  const access = await electivesDemoAccess();
  if (!access) redirect(`/${locale}/login/staff`);
  const demoPath = access === "admin" ? `/${locale}/admin/electives/demo` : `/${locale}/teacher/electives-demo`;

  const [ctx, schoolName] = await Promise.all([electivesContext(), getSchoolName()]);
  const spec = catalogueSpecs(ctx.catalogue).find((s) => s === sp.spec);
  if (!spec) redirect(demoPath);
  const backHref = `${demoPath}?spec=${encodeURIComponent(spec)}`;
  const ids = (v: string | undefined) => String(v ?? "").split(",").filter(Boolean);
  const main = ids(sp.main);
  const alt = ids(sp.alt);
  if (validateDeclaration({ catalogue: ctx.catalogue, spec, limits: ctx.config.limits, main, alt }).length > 0) {
    redirect(backHref);
  }

  const data = demoElectives(ctx, spec);
  return (
    <ElectivesPrint
      sample
      backHref={backHref}
      schoolName={schoolName}
      schoolYear={ctx.config.schoolYear}
      student={data.student}
      spec={spec}
      specGroup={data.specGroup}
      limit={data.limit}
      main={snapshotOf(main, ctx.catalogue)}
      alt={snapshotOf(alt, ctx.catalogue)}
      submittedAt={getNow()}
      deliveryNote={ctx.config.deliveryNote}
    />
  );
}
