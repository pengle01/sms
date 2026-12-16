"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/server/db";
import { getActiveAuth } from "@/server/authz";
import { EDUCATOR_ROLES } from "@/lib/rbac";
import {
  canSendHomegroupNotifications,
  canSendStaffNotifications,
  notificationChanged,
  signBody,
  unsignBody,
} from "@/lib/staffNotifications";
import { announcementFileIds } from "@/lib/announcements";
import { dropOrphanFiles } from "@/server/storedFiles";
import { homegroupRecipientIds, myHomegroups } from "@/server/homegroupTeachers";
import { writeAudit, requestMeta } from "@/server/audit";
import { ATTACHMENT_MAX_COUNT } from "@/lib/attachments";

/**
 * Send an ad-hoc notification to the teaching staff.
 *
 * `backTo` is the composer to return to — management composes from the teacher
 * noticeboard, the office from its own notifications page, and a secretary must
 * not be redirected into a portal her layout refuses.
 */
export async function sendStaffNotification(locale: string, backTo: string, formData: FormData) {
  const auth = await getActiveAuth();
  if (!auth) redirect(`/${locale}/login/staff`);
  // Fresh role check — management and the school office may compose
  if (!canSendStaffNotifications(auth.roles)) redirect(backTo);

  const title = (formData.get("title") as string | null)?.trim() ?? "";
  const body = (formData.get("body") as string | null)?.trim() ?? "";
  const mode = formData.get("mode") as string | null;
  const picked = formData.getAll("to").map(String);

  const back = backTo;
  if (!title) redirect(`${back}?error=title`);
  if (!body) redirect(`${back}?error=body`);
  if (mode !== "all" && picked.length === 0) redirect(`${back}?error=recipients`);

  const fileIds = await ownedFileIds(formData, auth.userId, back);

  // Resolve recipients server-side: active educators only, never the sender
  const recipients = await db.user.findMany({
    where: {
      isActive: true,
      role: { in: EDUCATOR_ROLES },
      id: { not: auth.userId, ...(mode === "all" ? {} : { in: picked }) },
    },
    select: { id: true },
  });
  if (recipients.length === 0) redirect(`${back}?error=recipients`);

  await deliver(auth.userId, title, body, fileIds, recipients.map((r) => r.id));
  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: "notification.staffSend",
    resource: "Notification",
    details: {
      title,
      recipients: recipients.length,
      mode: mode === "all" ? "all" : "picked",
      ...(fileIds.length > 0 ? { fileIds } : {}),
    },
  });

  redirect(`${back}?sent=${recipients.length}`);
}

/**
 * A homegroup teacher's notification to the teachers of one of their homegroups.
 * The recipients are always all of them, worked out here — whatever the form sends.
 */
export async function sendHomegroupNotification(locale: string, backTo: string, formData: FormData) {
  const auth = await getActiveAuth();
  if (!auth) redirect(`/${locale}/login/staff`);
  const homegroups = await myHomegroups(auth.userId);
  if (!canSendHomegroupNotifications(homegroups.length)) redirect(backTo);

  const title = (formData.get("title") as string | null)?.trim() ?? "";
  const body = (formData.get("body") as string | null)?.trim() ?? "";
  const homegroupId = (formData.get("homegroupId") as string | null) ?? "";
  if (!title) redirect(`${backTo}?error=title`);
  if (!body) redirect(`${backTo}?error=body`);
  const group = homegroups.find((g) => g.id === homegroupId);
  if (!group) redirect(`${backTo}?error=recipients`);

  const fileIds = await ownedFileIds(formData, auth.userId, backTo);
  const recipients = await homegroupRecipientIds(group.id, auth.userId);
  if (recipients.length === 0) redirect(`${backTo}?error=recipients`);

  await deliver(auth.userId, title, body, fileIds, recipients);
  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: "notification.homegroupSend",
    resource: "Notification",
    details: {
      title,
      homegroup: group.name,
      recipients: recipients.length,
      ...(fileIds.length > 0 ? { fileIds } : {}),
    },
  });
  redirect(`${backTo}?sent=${recipients.length}`);
}

export type EditNotificationResult =
  | { ok: true; recipients: number } // 0: nothing was changed, nobody was notified
  | { ok: false; error: "title" | "body" | "attachment" | "gone" };

/**
 * Edit a notification after sending it — its sender only. Every recipient gets
 * a new, unread notification with the corrected text, marked as edited, which
 * takes the place of the one they had; the old text stays in the audit log.
 * The recipients can't be changed. `id` is any one recipient's row.
 */
export async function editStaffNotification(id: string, formData: FormData): Promise<EditNotificationResult> {
  const auth = await getActiveAuth();
  if (!auth) return { ok: false, error: "gone" };
  const sent = await db.notification.findFirst({
    where: { id, senderId: auth.userId, type: "STAFF_MESSAGE" },
    select: { title: true, body: true, files: { select: { id: true } } },
  });
  if (!sent) return { ok: false, error: "gone" };

  const title = (formData.get("title") as string | null)?.trim() ?? "";
  const body = (formData.get("body") as string | null)?.trim() ?? "";
  if (!title) return { ok: false, error: "title" };
  if (!body) return { ok: false, error: "body" };

  const before = sent.files.map((f) => f.id);
  const added = [...new Set(formData.getAll("fileId").map(String).filter(Boolean))];
  const files = announcementFileIds({ existing: before, keep: formData.getAll("keepFileId").map(String), added });
  if ("error" in files) return { ok: false, error: "attachment" };
  if (added.length > 0) {
    const owned = await db.storedFile.count({ where: { id: { in: added }, uploadedById: auth.userId } });
    if (owned !== added.length) return { ok: false, error: "attachment" };
  }

  const oldBody = unsignBody(sent.body ?? "");
  if (!notificationChanged({ title: sent.title, body: oldBody, fileIds: before }, { title, body, fileIds: files.final })) {
    return { ok: true, recipients: 0 };
  }

  // The whole batch: the rows the sent history shows as one message.
  const rows = await db.notification.findMany({
    where: { senderId: auth.userId, type: "STAFF_MESSAGE", title: sent.title, body: sent.body },
    select: { id: true, userId: true, pinnedAt: true, user: { select: { isActive: true } } },
  });
  const recipients = [...new Set(rows.filter((r) => r.user.isActive).map((r) => r.userId))];
  await deliver(auth.userId, title, body, files.final, recipients, rows);
  await dropOrphanFiles(files.removed);
  await writeAudit({
    ...(await requestMeta()),
    userId: auth.userId,
    action: "notification.staffEdit",
    resource: "Notification",
    details: { titleBefore: sent.title, bodyBefore: oldBody, title, recipients: recipients.length, filesAdded: added.length, filesRemoved: files.removed.length },
  });
  revalidatePath("/[locale]/teacher/noticeboard", "page");
  revalidatePath("/[locale]/office/notifications", "page");
  return { ok: true, recipients: recipients.length };
}

/**
 * Every attachment must be one this sender just uploaded — otherwise any file id
 * could be pushed to teachers, including one from a staff-only notice.
 */
async function ownedFileIds(formData: FormData, userId: string, back: string): Promise<string[]> {
  const fileIds = [...new Set(formData.getAll("fileId").map(String).filter(Boolean))];
  if (fileIds.length > 0) {
    const owned = await db.storedFile.count({ where: { id: { in: fileIds }, uploadedById: userId } });
    if (fileIds.length > ATTACHMENT_MAX_COUNT || owned !== fileIds.length) redirect(`${back}?error=attachment`);
  }
  return fileIds;
}

/**
 * One notification per recipient, signed with the sender's timetable coding.
 * createMany cannot write relations, so attachments force one create each; in a
 * transaction so a partial send is impossible (at most ~130 teachers).
 * `replaces`: the rows an edited message takes the place of; whoever had
 * pinned theirs finds the new one pinned.
 */
async function deliver(
  senderUserId: string,
  title: string,
  body: string,
  fileIds: string[],
  recipientIds: string[],
  replaces: { id: string; userId: string; pinnedAt: Date | null }[] = [],
) {
  const sender = await db.user.findUnique({
    where: { id: senderUserId },
    select: { name: true, staffProfile: { select: { scheduleName: true } } },
  });
  const signature = sender?.staffProfile?.scheduleName ?? sender?.name ?? "";
  const signedBody = signBody(body, signature);
  const editedAt = replaces.length > 0 ? new Date() : null;
  const pins = new Map(replaces.flatMap((r) => (r.pinnedAt ? [[r.userId, r.pinnedAt] as const] : [])));
  await db.$transaction([
    ...recipientIds.map((id) =>
      db.notification.create({
        data: {
          userId: id,
          senderId: senderUserId,
          type: "STAFF_MESSAGE",
          title,
          body: signedBody,
          read: false,
          editedAt,
          pinnedAt: pins.get(id) ?? null,
          // The files are stored once; every recipient's row links to the same rows.
          files: { connect: fileIds.map((f) => ({ id: f })) },
        },
        select: { id: true },
      }),
    ),
    ...(replaces.length > 0 ? [db.notification.deleteMany({ where: { id: { in: replaces.map((r) => r.id) } } })] : []),
  ]);
}
