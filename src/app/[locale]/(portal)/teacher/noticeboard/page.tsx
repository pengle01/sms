import { StaffNotificationsHub } from "@/components/notifications/StaffNotificationsHub";

export default async function TeacherNotificationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string; tab?: string; with?: string; m?: string }>;
}) {
  const { locale } = await params;
  const { error, tab, with: chatWith, m } = await searchParams;
  return (
    <StaffNotificationsHub
      locale={locale}
      hub={`/${locale}/teacher/noticeboard`}
      error={error}
      tab={tab}
      chatWith={chatWith}
      chatMessage={m}
    />
  );
}
