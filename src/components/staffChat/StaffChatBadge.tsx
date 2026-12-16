"use client";

import { trpc } from "@/trpc/client";

/** How many conversations with colleagues have something unread; nothing at zero. */
export function StaffChatBadge() {
  const { data } = trpc.staffChat.unreadCount.useQuery(undefined, {
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  if (!data) return null;
  return (
    <span className="ml-auto text-xs font-semibold bg-amber-400 text-amber-900 rounded-full px-1.5 py-0.5 min-w-[1.25rem] text-center">
      {data}
    </span>
  );
}
