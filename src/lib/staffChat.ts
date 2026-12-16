// «Μηνύματα συναδέλφων»: private one-to-one messages between educators.
// Pure rules — unit-tested in staffChat.test.ts.

import type { Role } from "@/generated/prisma/client";
import { ATTACHMENT_MAX_COUNT } from "@/lib/attachments";
import { isUnread } from "@/lib/messaging";
import { isEducator } from "@/lib/rbac";

export const STAFF_CHAT_MAX = 5000;
/** Messages loaded at a time; «Παλαιότερα» asks for another page. */
export const STAFF_CHAT_PAGE = 100;
/** The bell's notification type; one per sender, gone once the chat is opened. */
export const STAFF_CHAT_TYPE = "STAFF_CHAT";

/** Everyone who works in the teacher portal — not the office, not a pure admin. */
export function canUseStaffChat(roles: readonly Role[]): boolean {
  return roles.some(isEducator);
}

/** The pair in stored order, or null for a chat with oneself. */
export function chatPair(me: string, other: string): { userAId: string; userBId: string } | null {
  if (me === other) return null;
  return me < other ? { userAId: me, userBId: other } : { userAId: other, userBId: me };
}

export interface ChatRead {
  userAId: string;
  aReadAt: Date | null;
  bReadAt: Date | null;
  lastMessageAt: Date;
}

/** Which read mark is mine. */
export function myReadField(chat: { userAId: string }, me: string): "aReadAt" | "bReadAt" {
  return chat.userAId === me ? "aReadAt" : "bReadAt";
}

export function chatUnread(chat: ChatRead, me: string): boolean {
  return isUnread({ lastMessageAt: chat.lastMessageAt, readAt: chat[myReadField(chat, me)] });
}

export type ChatMessageError = "empty" | "tooLong" | "tooManyFiles";

/** A message needs text or a file. Returns the text to store. */
export function checkChatMessage(
  raw: string,
  fileCount: number,
): { ok: true; body: string } | { ok: false; error: ChatMessageError } {
  const body = raw.replace(/\r\n/g, "\n").trim();
  if (!body && fileCount === 0) return { ok: false, error: "empty" };
  if (body.length > STAFF_CHAT_MAX) return { ok: false, error: "tooLong" };
  if (fileCount > ATTACHMENT_MAX_COUNT) return { ok: false, error: "tooManyFiles" };
  return { ok: true, body };
}

/** Only its author changes a message, and not once it is deleted. */
export function canChangeMessage(message: { authorId: string; deletedAt: Date | null }, me: string): boolean {
  return message.authorId === me && message.deletedAt === null;
}
