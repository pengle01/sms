import { redirect } from "next/navigation";
import { getSuperAdminAuth } from "@/server/authz";
import { ElectivesDemo } from "@/components/electives/ElectivesDemo";

/** The admin's copy of the counselors' demonstration. */
export default async function AdminElectivesDemoPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ spec?: string }>;
}) {
  const [{ locale }, { spec }] = await Promise.all([params, searchParams]);
  if (!(await getSuperAdminAuth())) redirect(`/${locale}/login/staff`);
  return <ElectivesDemo locale={locale} basePath={`/${locale}/admin/electives/demo`} spec={spec} />;
}
