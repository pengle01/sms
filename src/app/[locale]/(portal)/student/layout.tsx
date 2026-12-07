import { redirect } from "next/navigation";
import { getActiveAuth } from "@/server/authz";
import { Header } from "@/components/layout/Header";
import { SidebarContent } from "@/components/layout/SidebarContent";
import { studentElectivesAccess } from "@/server/electives";

export default async function StudentPortalLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const auth = await getActiveAuth();

  if (!auth || auth.role !== "STUDENT") {
    redirect(`/${locale}/login/student`);
  }

  const { session } = auth;
  const electivesAccess = await studentElectivesAccess(auth.userId);

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      <aside className="hidden print:!hidden lg:flex flex-col w-56 flex-shrink-0">
        <SidebarContent
          role="STUDENT"
          locale={locale}
          portal="student"
          userName={session.user?.name ?? undefined}
          electivesAccess={electivesAccess}
        />
      </aside>
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          userName={session.user?.name ?? undefined}
          userImage={session.user.image ?? undefined}
          locale={locale}
          role="STUDENT"
          portal="student"
          electivesAccess={electivesAccess}
        />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 print:p-0">{children}</main>
      </div>
    </div>
  );
}
