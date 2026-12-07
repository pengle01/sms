import { redirect } from "next/navigation";
import { electivesDemoAccess } from "@/server/electives";
import { ElectivesDemo } from "@/components/electives/ElectivesDemo";

/** The counselor's demonstration of the elective declaration. */
export default async function CounselorElectivesDemoPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ spec?: string }>;
}) {
  const [{ locale }, { spec }] = await Promise.all([params, searchParams]);
  if (!(await electivesDemoAccess())) redirect(`/${locale}/teacher/dashboard`);
  return <ElectivesDemo locale={locale} basePath={`/${locale}/teacher/electives-demo`} spec={spec} />;
}
