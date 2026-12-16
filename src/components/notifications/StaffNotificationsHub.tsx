import { redirect } from "next/navigation";
import Link from "next/link";
import { getActiveAuth } from "@/server/authz";
import { db } from "@/server/db";
import { canManageAnnouncements, canDeleteAnnouncement, canEditAnnouncement, announcementErrorKey } from "@/lib/announcements";
import { canSendHomegroupNotifications, canSendStaffNotifications, groupSentNotifications, unsignBody } from "@/lib/staffNotifications";
import { StaffChat } from "@/components/staffChat/StaffChat";
import { StaffChatBadge } from "@/components/staffChat/StaffChatBadge";
import { canUseStaffChat } from "@/lib/staffChat";
import { SentNotification } from "@/components/notifications/SentNotification";
import { myHomegroups } from "@/server/homegroupTeachers";
import { staffAuthorLabel } from "@/lib/staffName";
import { getUpcomingAnnouncements } from "@/server/announcements";
import { getTranslations } from "next-intl/server";
import { utcMidnight, localDateStr, fmtDisplayDate, fmtDisplayDateTime } from "@/lib/dates";
import { NotificationsBoard } from "@/components/notifications/NotificationsBoard";
import { ReferralTabs } from "@/components/referrals/ReferralTabs";
import { PenSquare, X, Send } from "lucide-react";
import { postAnnouncement, deleteAnnouncement, updateAnnouncement } from "@/components/announcements/announcement-actions";
import { AnnouncementComposer, EditableAnnouncement } from "@/components/announcements/AnnouncementComposer";
import { AttachmentList } from "@/components/attachments/AttachmentLink";

/**
 * The staff notifications hub: the inbox, the sent history, and the
 * announcement composer.
 *
 * Shared by the teacher portal and the office, because what a reader may do
 * here follows from their role, not from the URL. `hub` is the portal's own
 * path — the two live at different addresses (/teacher/noticeboard and
 * /office/notifications), so links and the composer's return target are passed
 * in rather than guessed.
 */
export async function StaffNotificationsHub({
  locale,
  hub,
  error,
  tab,
  chatWith,
  chatMessage,
}: {
  locale: string;
  hub: string;
  /** `?error=` forwarded by the composer's redirect. */
  error?: string;
  /** `?tab=chat&with=<user>&m=<message>`: where a chat notification leads. */
  tab?: string;
  chatWith?: string;
  chatMessage?: string;
}) {
  const auth = await getActiveAuth();
  if (!auth) redirect(`/${locale}/login/staff`);
  const t = await getTranslations("staffNotify");
  const td = await getTranslations("dashboard");
  const tNav = await getTranslations("nav");

  const canManage = canManageAnnouncements(auth.roles);
  // Homegroup teachers send too — to their own homegroup's teachers only.
  const canSend =
    canSendStaffNotifications(auth.roles) ||
    canSendHomegroupNotifications((await myHomegroups(auth.userId)).length);
  const canChat = canUseStaffChat(auth.roles);
  const announcementError = announcementErrorKey(error);

  // The two halves are gated separately: announcements belong to whoever may
  // post them, the sent history to whoever may send. The counselor may send but
  // not post, so keying both off one flag would hide their own sent messages.
  const today = utcMidnight();
  const [announcements, sentRows] = await Promise.all([
    canManage ? getUpcomingAnnouncements(today) : [],
    canSend
      ? db.notification.findMany({
          where: { senderId: auth.userId, type: "STAFF_MESSAGE" },
          select: {
            id: true,
            title: true,
            body: true,
            createdAt: true,
            read: true,
            noticedAt: true,
            editedAt: true,
            files: { select: { id: true, filename: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 400,
        })
      : [],
  ]);
  const sentHistory = groupSentNotifications(sentRows);

  const todayIso = localDateStr();

  const announcementsTab = (
    <div className="space-y-3">
      <AnnouncementComposer action={postAnnouncement.bind(null, locale, hub)} todayIso={todayIso} />

      {announcements.length === 0 ? (
        <p className="text-sm text-slate-400 border-t border-slate-100 pt-3">{td("noAnnouncements")}</p>
      ) : (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          {announcements.map((a) => {
            const dayIso = a.pinnedUntil.toISOString().slice(0, 10);
            return (
              <EditableAnnouncement
                key={a.id}
                canEdit={canEditAnnouncement(auth.roles, a.authorId, auth.userId)}
                action={updateAnnouncement.bind(null, locale, hub)}
                todayIso={todayIso}
                initial={{ id: a.id, title: a.title, body: a.body, dayIso, files: a.files.map((f) => ({ id: f.id, filename: f.filename })) }}
                view={
                  <>
                    {a.title && <p className="text-sm font-semibold text-slate-900">{a.title}</p>}
                    <p className="text-sm text-slate-700 whitespace-pre-wrap">{a.body}</p>
                    <AttachmentList files={a.files} className="mt-2" />
                    <p className="text-xs text-slate-400 mt-1">
                      {staffAuthorLabel(
                        { role: a.author.role, name: a.author.name, scheduleName: a.author.staffProfile?.scheduleName },
                        td("officeAuthor"),
                      )}{" "}
                      ·{" "}
                      <span className={dayIso === todayIso ? "font-semibold text-amber-700" : ""}>
                        {dayIso === todayIso ? td("todayLabel") : fmtDisplayDate(a.pinnedUntil)}
                      </span>
                    </p>
                  </>
                }
                actions={
                  canDeleteAnnouncement(auth.roles, a.authorId, auth.userId) && (
                    <form action={deleteAnnouncement.bind(null, locale, hub)}>
                      <input type="hidden" name="id" value={a.id} />
                      <button
                        type="submit"
                        aria-label={td("deleteAnnouncement")}
                        className="text-slate-300 hover:text-red-500 transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </form>
                  )
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );

  const sentTab =
    sentHistory.length === 0 ? (
      <p className="text-sm text-slate-400">{t("noSent")}</p>
    ) : (
      <div className="divide-y divide-slate-100">
        {sentHistory.map((b) => (
          <SentNotification
            key={b.id}
            id={b.id}
            title={b.title}
            body={unsignBody(b.body)}
            files={b.files}
            sentAt={fmtDisplayDateTime(b.sentAt)}
            edited={b.edited}
            seen={b.seen}
            total={b.total}
          />
        ))}
      </div>
    );

  return (
    <div className="space-y-5">
      {announcementError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-sm text-red-700">
          {td(`err_${announcementError}`)}
        </div>
      )}
      <h2 className="text-2xl font-bold text-slate-900">{tNav("communication")}</h2>

      {canManage || canSend || canChat ? (
        <ReferralTabs
          // Keyed by the link: a notification opened from this very page still
          // switches to its conversation.
          key={[tab, chatWith, chatMessage].join()}
          initialKey={tab === "chat" && canChat ? "chat" : "messages"}
          variant="underline"
          tabs={[
            {
              key: "messages",
              label: t("tabMessages"),
              content: (
                <div className="space-y-4">
                  {/* Management and the office compose ad-hoc messages to teachers —
                      inside the tab, like «Νέα Ανακοίνωση» in its own. */}
                  {canSend && (
                    <Link
                      href={`${hub}/compose`}
                      className="inline-flex w-fit items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 transition-colors"
                    >
                      <PenSquare className="w-4 h-4" />
                      {t("newMessage")}
                    </Link>
                  )}
                  <NotificationsBoard locale={locale} canPin />
                  {/* Sent staff-notification history lives under Notifications (received vs sent),
                      collapsed by default so it doesn't crowd the inbox. */}
                  {canSend && (
                  <details className="group border-t border-slate-100 pt-4">
                    <summary className="flex w-fit cursor-pointer list-none items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900 [&::-webkit-details-marker]:hidden">
                      <Send className="w-4 h-4 text-slate-400" />
                      {t("sentHistory")}
                      <span className="font-normal text-slate-400">({sentHistory.length})</span>
                    </summary>
                    <div className="mt-3">{sentTab}</div>
                  </details>
                  )}
                </div>
              ),
            },
            ...(canChat
              ? [
                  {
                    key: "chat",
                    label: (
                      <>
                        {t("tabChat")}
                        <StaffChatBadge />
                      </>
                    ),
                    content: <StaffChat initialWith={chatWith} />,
                  },
                ]
              : []),
            ...(canManage
              ? [{ key: "announcements", label: td("announcements"), content: announcementsTab }]
              : []),
          ]}
        />
      ) : (
        <NotificationsBoard locale={locale} canPin />
      )}
    </div>
  );
}
