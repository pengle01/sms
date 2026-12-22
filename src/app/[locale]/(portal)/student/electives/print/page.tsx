import { redirect } from "next/navigation";
import { getActiveAuth } from "@/server/authz";
import { db } from "@/server/db";
import { loadStudentElectives } from "@/server/electives";
import { getSchoolName } from "@/lib/schoolConfig";
import { ElectivesPrint } from "@/components/electives/ElectivesPrint";
import { submitterLabel } from "@/lib/electives";

/** The student's submitted declaration as the A4 form for the guardian to sign. */
export default async function StudentElectivesPrintPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const auth = await getActiveAuth();
  if (!auth || auth.role !== "STUDENT") redirect(`/${locale}/login/student`);
  const me = await db.studentProfile.findUnique({ where: { userId: auth.userId }, select: { id: true } });
  if (!me) redirect(`/${locale}/login/student`);

  const [data, schoolName] = await Promise.all([loadStudentElectives(me.id), getSchoolName()]);
  if (!data?.declaration) redirect(`/${locale}/student/electives`);
  const d = data.declaration;

  return (
    <ElectivesPrint
      backHref={`/${locale}/student/electives`}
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
