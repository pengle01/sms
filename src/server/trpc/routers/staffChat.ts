import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, protectedProcedure } from "../init";
import { EDUCATOR_ROLES } from "@/lib/rbac";
import { staffDisplayName } from "@/lib/staffName";
import { announcementFileIds } from "@/lib/announcements";
import {
  STAFF_CHAT_PAGE,
  STAFF_CHAT_TYPE,
  canChangeMessage,
  canUseStaffChat,
  chatPair,
  chatUnread,
  checkChatMessage,
  myReadField,
} from "@/lib/staffChat";
import { dropOrphanFiles } from "@/server/storedFiles";

// «Μηνύματα συναδέλφων»: private one-to-one messages between educators. Only
// the two people in a chat can read it — there is no oversight view.

const educatorProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canUseStaffChat(ctx.effectiveRoles)) throw new TRPCError({ code: "FORBIDDEN" });
  return next({ ctx });
});

const PERSON = {
  id: true,
  name: true,
  isActive: true,
  role: true,
  staffProfile: { select: { scheduleName: true } },
} as const;

type Person = { id: string; name: string | null; isActive: boolean; role: string; staffProfile: { scheduleName: string | null } | null };

const label = (p: Person) => staffDisplayName({ scheduleName: p.staffProfile?.scheduleName, user: { name: p.name } });
/** Someone who can still receive a message. */
const reachable = (p: Person) => p.isActive && (EDUCATOR_ROLES as string[]).includes(p.role);

export const staffChatRouter = createTRPCRouter({
  /** Everyone the caller may write to. */
  colleagues: educatorProcedure.query(async ({ ctx }) => {
    const users = await ctx.db.user.findMany({
      where: { isActive: true, role: { in: EDUCATOR_ROLES }, id: { not: ctx.session.user.id } },
      select: PERSON,
    });
    return users
      .map((u) => ({ id: u.id, label: label(u), name: u.name }))
      .sort((a, b) => a.label.localeCompare(b.label, "el"));
  }),

  /** The caller's conversations, latest first. */
  list: educatorProcedure.query(async ({ ctx }) => {
    const me = ctx.session.user.id;
    const chats = await ctx.db.staffChat.findMany({
      where: { OR: [{ userAId: me }, { userBId: me }] },
      orderBy: { lastMessageAt: "desc" },
      include: {
        userA: { select: PERSON },
        userB: { select: PERSON },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { body: true, authorId: true, deletedAt: true, _count: { select: { files: true } } },
        },
      },
    });
    return chats.map((c) => {
      const other = c.userAId === me ? c.userB : c.userA;
      const last = c.messages[0];
      return {
        userId: other.id,
        label: label(other),
        lastMessageAt: c.lastMessageAt,
        unread: chatUnread(c, me),
        last: last
          ? { text: last.body.slice(0, 120), mine: last.authorId === me, deleted: !!last.deletedAt, files: last._count.files }
          : null,
      };
    });
  }),

  unreadCount: educatorProcedure.query(async ({ ctx }) => {
    const me = ctx.session.user.id;
    const chats = await ctx.db.staffChat.findMany({
      where: { OR: [{ userAId: me }, { userBId: me }] },
      select: { userAId: true, aReadAt: true, bReadAt: true, lastMessageAt: true },
    });
    return chats.filter((c) => chatUnread(c, me)).length;
  }),

  /**
   * The conversation with one colleague: its latest `limit` messages, oldest
   * first. Opening it marks it read and clears its notification. Empty when
   * the two haven't written yet.
   */
  thread: educatorProcedure
    .input(z.object({ userId: z.string(), limit: z.number().int().min(1).max(5000).default(STAFF_CHAT_PAGE) }))
    .query(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const pair = chatPair(me, input.userId);
      if (!pair) throw new TRPCError({ code: "BAD_REQUEST" });
      const [other, chat] = await Promise.all([
        ctx.db.user.findUnique({ where: { id: input.userId }, select: PERSON }),
        ctx.db.staffChat.findUnique({
          where: { userAId_userBId: pair },
          include: {
            messages: {
              orderBy: { createdAt: "desc" },
              take: input.limit + 1,
              include: { files: { select: { id: true, filename: true, size: true } } },
            },
          },
        }),
      ]);
      // Anyone outside the staff is "not found", whatever the id.
      if (!other || (!chat && !reachable(other))) throw new TRPCError({ code: "NOT_FOUND" });

      if (chat && chatUnread(chat, me)) {
        await ctx.db.staffChat.update({ where: { id: chat.id }, data: { [myReadField(chat, me)]: new Date() } });
      }
      await ctx.db.notification.deleteMany({ where: { userId: me, senderId: other.id, type: STAFF_CHAT_TYPE } });

      const rows = chat?.messages ?? [];
      return {
        userId: other.id,
        label: label(other),
        name: other.name,
        canSend: reachable(other),
        hasOlder: rows.length > input.limit,
        messages: rows
          .slice(0, input.limit)
          .reverse()
          .map((m) => ({
            id: m.id,
            body: m.body,
            files: m.files,
            createdAt: m.createdAt,
            edited: !!m.editedAt,
            deleted: !!m.deletedAt,
            mine: m.authorId === me,
          })),
      };
    }),

  send: educatorProcedure
    .input(z.object({ userId: z.string(), body: z.string(), fileIds: z.array(z.string()).default([]) }))
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const pair = chatPair(me, input.userId);
      const other = await ctx.db.user.findUnique({ where: { id: input.userId }, select: PERSON });
      if (!pair || !other || !reachable(other)) throw new TRPCError({ code: "NOT_FOUND" });

      const fileIds = [...new Set(input.fileIds)];
      const checked = checkChatMessage(input.body, fileIds.length);
      if (!checked.ok) throw new TRPCError({ code: "BAD_REQUEST", message: checked.error });
      // Only files the sender uploaded — never another file by its id.
      if (fileIds.length > 0) {
        const owned = await ctx.db.storedFile.count({ where: { id: { in: fileIds }, uploadedById: me } });
        if (owned !== fileIds.length) throw new TRPCError({ code: "FORBIDDEN" });
      }

      const sender = await ctx.db.user.findUniqueOrThrow({ where: { id: me }, select: PERSON });
      await ctx.db.$transaction(async (tx) => {
        const now = new Date();
        const read = { [myReadField(pair, me)]: now };
        const chat = await tx.staffChat.upsert({
          where: { userAId_userBId: pair },
          create: { ...pair, ...read, lastMessageAt: now },
          update: { ...read, lastMessageAt: now },
          select: { id: true },
        });
        const message = await tx.staffChatMessage.create({
          data: {
            chatId: chat.id,
            authorId: me,
            body: checked.body,
            createdAt: now,
            files: { connect: fileIds.map((id) => ({ id })) },
          },
          select: { id: true },
        });
        // One notification per sender, however many messages — and none of the
        // text, which its author may still edit or delete.
        await tx.notification.deleteMany({ where: { userId: other.id, senderId: me, type: STAFF_CHAT_TYPE } });
        await tx.notification.create({
          data: {
            userId: other.id,
            senderId: me,
            type: STAFF_CHAT_TYPE,
            title: `Νέο μήνυμα από ${label(sender)}`,
            linkUrl: `/teacher/noticeboard?tab=chat&with=${me}&m=${message.id}`,
          },
        });
      });
      return { ok: true };
    }),

  /** The author corrects the text, or drops some of the files. */
  edit: educatorProcedure
    .input(z.object({ id: z.string(), body: z.string(), keepFileIds: z.array(z.string()) }))
    .mutation(async ({ ctx, input }) => {
      const message = await ctx.db.staffChatMessage.findUnique({
        where: { id: input.id },
        select: { authorId: true, deletedAt: true, body: true, files: { select: { id: true } } },
      });
      if (!message || !canChangeMessage(message, ctx.session.user.id)) throw new TRPCError({ code: "NOT_FOUND" });
      const files = announcementFileIds({ existing: message.files.map((f) => f.id), keep: input.keepFileIds, added: [] });
      if ("error" in files) throw new TRPCError({ code: "BAD_REQUEST" });
      const checked = checkChatMessage(input.body, files.final.length);
      if (!checked.ok) throw new TRPCError({ code: "BAD_REQUEST", message: checked.error });
      if (checked.body === message.body && files.removed.length === 0) return { ok: true };

      await ctx.db.staffChatMessage.update({
        where: { id: input.id },
        data: { body: checked.body, editedAt: new Date(), files: { disconnect: files.removed.map((id) => ({ id })) } },
      });
      await dropOrphanFiles(files.removed);
      return { ok: true };
    }),

  /** The author deletes a message: its text and files are erased for both. */
  remove: educatorProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const message = await ctx.db.staffChatMessage.findUnique({
      where: { id: input.id },
      select: { authorId: true, deletedAt: true, files: { select: { id: true } } },
    });
    if (!message || !canChangeMessage(message, ctx.session.user.id)) throw new TRPCError({ code: "NOT_FOUND" });
    await ctx.db.staffChatMessage.update({
      where: { id: input.id },
      data: { body: "", deletedAt: new Date(), files: { set: [] } },
    });
    await dropOrphanFiles(message.files.map((f) => f.id));
    return { ok: true };
  }),
});
