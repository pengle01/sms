import { describe, it, expect } from "vitest";
import {
  STAFF_CHAT_MAX,
  canChangeMessage,
  canUseStaffChat,
  chatPair,
  chatUnread,
  checkChatMessage,
  myReadField,
} from "@/lib/staffChat";

describe("canUseStaffChat", () => {
  it("is for educators of every rank", () => {
    for (const r of ["TEACHER", "STUDENT_COUNSELOR", "HEADTEACHER_A", "HEADTEACHER_B", "HEADMASTER"] as const) {
      expect(canUseStaffChat([r])).toBe(true);
    }
    expect(canUseStaffChat(["TEACHER", "SUPER_ADMIN"])).toBe(true);
  });
  it("is not for the office, a pure admin, parents, students or chaperones", () => {
    for (const r of ["SCHOOL_ADMIN", "SUPER_ADMIN", "PARENT", "STUDENT", "CHAPERONE"] as const) {
      expect(canUseStaffChat([r])).toBe(false);
    }
  });
});

describe("chatPair", () => {
  it("is the same whoever starts, so a pair has one chat", () => {
    expect(chatPair("b", "a")).toEqual({ userAId: "a", userBId: "b" });
    expect(chatPair("a", "b")).toEqual(chatPair("b", "a"));
  });
  it("refuses a chat with oneself", () => {
    expect(chatPair("a", "a")).toBeNull();
  });
});

describe("chatUnread", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 2, 16, 9, m));
  const chat = { userAId: "a", aReadAt: at(10), bReadAt: null, lastMessageAt: at(10) };
  it("reads each side's own mark", () => {
    expect(myReadField(chat, "a")).toBe("aReadAt");
    expect(myReadField(chat, "b")).toBe("bReadAt");
    expect(chatUnread(chat, "a")).toBe(false); // the sender, marked at sending
    expect(chatUnread(chat, "b")).toBe(true);
    expect(chatUnread({ ...chat, bReadAt: at(11) }, "b")).toBe(false);
    expect(chatUnread({ ...chat, lastMessageAt: at(12) }, "a")).toBe(true);
  });
});

describe("checkChatMessage", () => {
  it("needs text or a file", () => {
    expect(checkChatMessage("  \n ", 0)).toEqual({ ok: false, error: "empty" });
    expect(checkChatMessage("", 1)).toEqual({ ok: true, body: "" });
    expect(checkChatMessage(" γεια\r\nσου ", 0)).toEqual({ ok: true, body: "γεια\nσου" });
  });
  it("limits the length and the number of files", () => {
    expect(checkChatMessage("α".repeat(STAFF_CHAT_MAX), 0).ok).toBe(true);
    expect(checkChatMessage("α".repeat(STAFF_CHAT_MAX + 1), 0)).toEqual({ ok: false, error: "tooLong" });
    expect(checkChatMessage("α", 6)).toEqual({ ok: false, error: "tooManyFiles" });
  });
});

describe("canChangeMessage", () => {
  it("is the author's, until it is deleted", () => {
    expect(canChangeMessage({ authorId: "a", deletedAt: null }, "a")).toBe(true);
    expect(canChangeMessage({ authorId: "a", deletedAt: null }, "b")).toBe(false);
    expect(canChangeMessage({ authorId: "a", deletedAt: new Date() }, "a")).toBe(false);
  });
});
