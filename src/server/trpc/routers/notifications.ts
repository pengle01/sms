import { z } from "zod";
import { createTRPCRouter, protectedProcedure } from "../init";

export const notificationsRouter = createTRPCRouter({
  // For the bell dropdown — the 10 most recent
  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.notification.findMany({
      where: { userId: ctx.session.user.id },
      orderBy: { createdAt: "desc" },
      take: 10,
    });
  }),

  // For the full notifications page — split into active and noticed
  listPage: protectedProcedure.query(async ({ ctx }) => {
    const [active, noticed] = await Promise.all([
      ctx.db.notification.findMany({
        where: { userId: ctx.session.user.id, noticedAt: null },
        orderBy: { createdAt: "desc" },
        include: { files: true },
      }),
      ctx.db.notification.findMany({
        where: { userId: ctx.session.user.id, noticedAt: { not: null } },
        orderBy: { noticedAt: "desc" },
        include: { files: true },
      }),
    ]);
    return { active, noticed };
  }),

  unreadCount: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.notification.count({
      where: { userId: ctx.session.user.id, read: false },
    });
  }),

  markRead: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.notification.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: { read: true },
      });
    }),

  markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
    return ctx.db.notification.updateMany({
      where: { userId: ctx.session.user.id, read: false },
      data: { read: true },
    });
  }),

  // Explicitly acknowledge a notification (moves to "Noticed" tab)
  markNoticed: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.notification.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: { read: true, noticedAt: new Date() },
      });
    }),

  /** Keep a notification on top of the caller's own list, or let it go. */
  setPinned: protectedProcedure
    .input(z.object({ id: z.string(), pinned: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.notification.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: { pinnedAt: input.pinned ? new Date() : null },
      });
    }),

  markAllNoticed: protectedProcedure.mutation(async ({ ctx }) => {
    return ctx.db.notification.updateMany({
      where: { userId: ctx.session.user.id, noticedAt: null },
      data: { read: true, noticedAt: new Date() },
    });
  }),
});
