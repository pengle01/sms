import { redirect } from "next/navigation";
import { guardianAccess } from "@/server/guardianAccess";
import { loadStudentElectives } from "@/server/electives";
import { getSchoolName } from "@/lib/schoolConfig";
import { ElectivesPrint } from "@/components/electives/ElectivesPrint";
import { submitterLabel } from "@/lib/electives";

/** The child's submitted declaration as the A4 form the parent signs. */
export default async function ChildElectivesPrintPage({
  params,
}: {
  params: Promise<{ locale: string; studentId: string }>;
}) {
  const { locale, studentId } = await params;
  const { home, studentIds } = await guardianAccess(locale);
  if (home.endsWith("/chaperone/students") || !studentIds.has(studentId)) redirect(home);

  const [data, schoolName] = await Promise.all([loadStudentElectives(studentId), getSchoolName()]);
  const back = `/${locale}/parent/children/${studentId}/electives`;
  if (!data?.declaration) redirect(back);
  const d = data.declaration;

  return (
    <ElectivesPrint
      backHref={back}
      schoolName={schoolName}
      schoolYear={data.config.schoolYear}
      student={data.student}
      spec={d.spec}
      specGroup={data.specGroup}
      limit={data.limit}
      main={d.main}
      alt={d.alt}
      submittedAt={d.submittedAt}
      submittedBy={submitterLabel(d.submittedBy)}
      deliveryNote={data.config.deliveryNote}
    />
  );
}
