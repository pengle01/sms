import { redirect } from "next/navigation";
import { getActiveAuth } from "@/server/authz";
import { Header } from "@/components/layout/Header";
import { SidebarContent } from "@/components/layout/SidebarContent";
import { db } from "@/server/db";
import { electivesVisibleFor } from "@/server/electives";

export default async function ParentPortalLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const auth = await getActiveAuth();

  if (!auth || auth.role !== "PARENT") {
    redirect(`/${locale}/login/parent`);
  }

  const { session } = auth;
  const links = await db.parentStudent.findMany({
    where: { parentProfile: { userId: auth.userId } },
    select: { studentProfileId: true },
  });
  const electivesAccess = (await electivesVisibleFor(links.map((l) => l.studentProfileId))).size > 0;

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      <aside className="hidden print:!hidden lg:flex flex-col w-56 flex-shrink-0">
        <SidebarContent
          role="PARENT"
          locale={locale}
          portal="parent"
          userName={session.user?.name ?? undefined}
          electivesAccess={electivesAccess}
        />
      </aside>
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          userName={session.user?.name ?? undefined}
          userImage={session.user.image ?? undefined}
          locale={locale}
          role="PARENT"
          portal="parent"
          electivesAccess={electivesAccess}
        />
        <main className="flex-1 overflow-y-auto p-4 md:p-6 print:p-0">{children}</main>
      </div>
    </div>
  );
}
