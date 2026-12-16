"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ChevronLeft, Loader2, Paperclip, Pencil, Plus, Search, Send, Trash2, Undo2, X } from "lucide-react";
import { trpc } from "@/trpc/client";
import { AttachmentList } from "@/components/attachments/AttachmentLink";
import { AttachmentPicker, uploadAttachments } from "@/components/attachments/AttachmentPicker";
import { fmtDisplayDateTime } from "@/lib/dates";
import { STAFF_CHAT_MAX, STAFF_CHAT_PAGE } from "@/lib/staffChat";
import { matchesSearch } from "@/lib/textSearch";
import { cn } from "@/lib/utils";

const FIELD =
  "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500";

/** «Μηνύματα συναδέλφων»: the caller's private conversations with other educators. */
export function StaffChat({ initialWith }: { initialWith?: string }) {
  const t = useTranslations("staffChat");
  const [userId, setUserId] = useState<string | null>(initialWith ?? null);
  const [picking, setPicking] = useState(false);
  const list = trpc.staffChat.list.useQuery(undefined, { refetchInterval: 20_000, refetchOnWindowFocus: true });

  const open = (id: string) => {
    setUserId(id);
    setPicking(false);
  };
  const rightPane = picking || !!userId;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">{t("intro")}</p>
        <button
          type="button"
          onClick={() => {
            setPicking(true);
            setUserId(null);
          }}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" />
          {t("new")}
        </button>
      </div>

      <div className="flex h-[70vh] min-h-96 overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className={cn("w-full flex-shrink-0 overflow-y-auto border-slate-100 md:w-80 md:border-r", rightPane && "hidden md:block")}>
          {list.isLoading ? (
            <Loading />
          ) : !list.data?.length ? (
            <p className="px-4 py-10 text-center text-sm text-slate-400">{t("empty")}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {list.data.map((c) => (
                <li key={c.userId}>
                  <button
                    type="button"
                    onClick={() => open(c.userId)}
                    className={cn("w-full px-4 py-3 text-left hover:bg-slate-50", userId === c.userId && "bg-emerald-50")}
                  >
                    <span className="flex items-center gap-2">
                      {c.unread && <span className="h-2 w-2 flex-shrink-0 rounded-full bg-emerald-500" />}
                      <span className={cn("truncate text-sm", c.unread ? "font-semibold text-slate-900" : "text-slate-700")}>
                        {c.label}
                      </span>
                      <span className="ml-auto flex-shrink-0 text-[11px] text-slate-400">{fmtDisplayDateTime(c.lastMessageAt)}</span>
                    </span>
                    {c.last && (
                      <span className={cn("mt-0.5 block truncate text-xs text-slate-500", c.last.deleted && "italic")}>
                        {c.last.mine && `${t("you")}: `}
                        {c.last.deleted ? t("deleted") : c.last.text || t("filesOnly", { count: c.last.files })}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={cn("min-w-0 flex-1 flex-col", rightPane ? "flex" : "hidden md:flex")}>
          {picking ? (
            <ColleaguePicker onPick={open} onCancel={() => setPicking(false)} />
          ) : userId ? (
            // Keyed: each conversation keeps its own draft and scroll.
            <Thread key={userId} userId={userId} onBack={() => setUserId(null)} />
          ) : (
            <p className="m-auto p-6 text-sm text-slate-400">{t("choose")}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function ColleaguePicker({ onPick, onCancel }: { onPick: (id: string) => void; onCancel: () => void }) {
  const t = useTranslations("staffChat");
  const [q, setQ] = useState("");
  const { data, isLoading } = trpc.staffChat.colleagues.useQuery();
  if (isLoading) return <Loading />;
  const shown = (data ?? []).filter((c) => matchesSearch(`${c.label} ${c.name ?? ""}`, q));
  return (
    <>
      <div className="flex items-center gap-2 border-b border-slate-100 p-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("searchColleague")}
            aria-label={t("searchColleague")}
            className={cn(FIELD, "pl-9")}
          />
        </div>
        <button type="button" onClick={onCancel} className="text-sm text-slate-500 hover:text-slate-700">
          {t("cancel")}
        </button>
      </div>
      <ul className="flex-1 divide-y divide-slate-50 overflow-y-auto">
        {shown.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onPick(c.id)} className="w-full px-4 py-2.5 text-left hover:bg-slate-50">
              <span className="text-sm font-medium text-slate-900">{c.label}</span>
              {c.name && c.name !== c.label && <span className="ml-2 text-xs text-slate-400">{c.name}</span>}
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="px-4 py-10 text-center text-sm text-slate-400">{t("noColleague")}</li>}
      </ul>
    </>
  );
}

function Thread({ userId, onBack }: { userId: string; onBack: () => void }) {
  const t = useTranslations("staffChat");
  const ta = useTranslations("attachments");
  const utils = trpc.useUtils();
  const [limit, setLimit] = useState(STAFF_CHAT_PAGE);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const thread = trpc.staffChat.thread.useQuery(
    { userId, limit },
    { refetchInterval: 10_000, refetchOnWindowFocus: true, placeholderData: (previous) => previous, retry: false },
  );
  const lastId = thread.data?.messages.at(-1)?.id;

  // Opening (or receiving in) a thread marks it read on the server: bring the
  // list, the badges and the bell up to date, and show the newest message.
  useEffect(() => {
    if (!thread.data?.userId) return;
    end.current?.scrollIntoView({ block: "nearest" });
    void utils.staffChat.list.invalidate();
    void utils.staffChat.unreadCount.invalidate();
    void utils.notifications.invalidate();
  }, [thread.data?.userId, lastId, utils]);

  const refresh = () => Promise.all([utils.staffChat.thread.invalidate(), utils.staffChat.list.invalidate()]);
  const onError = () => toast.error(t("failed"));
  const send = trpc.staffChat.send.useMutation({
    onSuccess: () => {
      setText("");
      setFiles([]);
      setAttaching(false);
      void refresh();
    },
    onError,
  });
  const remove = trpc.staffChat.remove.useMutation({ onSuccess: refresh, onError });

  if (thread.isError) return <p className="m-auto p-6 text-sm text-slate-400">{t("unavailable")}</p>;
  if (!thread.data) return <Loading />;
  const { label, name, canSend, hasOlder, messages } = thread.data;
  const busy = uploading || send.isPending;
  const ready = !busy && (!!text.trim() || files.length > 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setUploading(true);
    const fileIds = await uploadAttachments(files, "staffChat", ta);
    setUploading(false);
    if (fileIds !== null) send.mutate({ userId, body: text, fileIds });
  }

  return (
    <>
      <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <button type="button" onClick={onBack} aria-label={t("back")} className="text-slate-500 md:hidden">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <p className="min-w-0 truncate text-sm font-semibold text-slate-900">
          {label}
          {name && name !== label && <span className="ml-2 text-xs font-normal text-slate-400">{name}</span>}
        </p>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {hasOlder && (
          <button
            type="button"
            onClick={() => setLimit((l) => l + STAFF_CHAT_PAGE)}
            className="mx-auto block text-xs font-medium text-emerald-700 hover:underline"
          >
            {t("older")}
          </button>
        )}
        {messages.length === 0 && <p className="py-10 text-center text-sm text-slate-400">{t("firstMessage")}</p>}
        {messages.map((m) => (
          <div key={m.id} className={cn("flex max-w-[85%] flex-col", m.mine ? "ml-auto items-end" : "items-start")}>
            {editingId === m.id && !m.deleted ? (
              <EditMessage message={m} onDone={() => setEditingId(null)} onSaved={refresh} />
            ) : (
              <>
                {m.deleted ? (
                  <p className="rounded-2xl border border-slate-200 px-3 py-2 text-sm italic text-slate-400">{t("deleted")}</p>
                ) : (
                  <>
                    {m.body && (
                      <p
                        className={cn(
                          "whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm [overflow-wrap:anywhere]",
                          m.mine ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-800",
                        )}
                      >
                        {m.body}
                      </p>
                    )}
                    <AttachmentList files={m.files} className={cn("mt-1", m.mine && "justify-end")} />
                  </>
                )}
                <span className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-400">
                  {fmtDisplayDateTime(m.createdAt)}
                  {m.edited && !m.deleted && <span className="text-amber-700">{t("edited")}</span>}
                  {m.mine && !m.deleted && (
                    <>
                      <button type="button" onClick={() => setEditingId(m.id)} aria-label={t("edit")} title={t("edit")} className="p-0.5 hover:text-emerald-700">
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={remove.isPending}
                        onClick={() => confirm(t("deleteConfirm")) && remove.mutate({ id: m.id })}
                        aria-label={t("delete")}
                        title={t("delete")}
                        className="p-0.5 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </span>
              </>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>

      {canSend ? (
        <form onSubmit={submit} className="space-y-2 border-t border-slate-100 p-3">
          {attaching && <AttachmentPicker files={files} onChange={setFiles} />}
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => {
                setAttaching((a) => !a);
                setFiles([]);
              }}
              aria-label={t("attach")}
              title={t("attach")}
              aria-pressed={attaching}
              className={cn("h-10 rounded-lg border border-slate-200 px-3 hover:bg-slate-50", attaching ? "text-emerald-700" : "text-slate-500")}
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={2}
              maxLength={STAFF_CHAT_MAX}
              placeholder={t("placeholder")}
              aria-label={t("placeholder")}
              className={cn(FIELD, "resize-none")}
            />
            <button
              type="submit"
              disabled={!ready}
              aria-label={t("send")}
              title={t("send")}
              className="h-10 rounded-lg bg-emerald-600 px-4 text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </div>
        </form>
      ) : (
        <p className="border-t border-slate-100 bg-slate-50 p-3 text-sm text-slate-500">{t("closed")}</p>
      )}
    </>
  );
}

function EditMessage({
  message,
  onDone,
  onSaved,
}: {
  message: { id: string; body: string; files: { id: string; filename: string }[] };
  onDone: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations("staffChat");
  const [body, setBody] = useState(message.body);
  const [removed, setRemoved] = useState<string[]>([]);
  const kept = message.files.filter((f) => !removed.includes(f.id));
  const edit = trpc.staffChat.edit.useMutation({
    onSuccess: async () => {
      await onSaved();
      onDone();
    },
    onError: () => toast.error(t("failed")),
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        edit.mutate({ id: message.id, body, keepFileIds: kept.map((f) => f.id) });
      }}
      className="w-[min(28rem,75vw)] space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-2"
    >
      <textarea
        autoFocus
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={STAFF_CHAT_MAX}
        aria-label={t("edit")}
        className={cn(FIELD, "bg-white")}
      />
      {message.files.map((f) => {
        const gone = removed.includes(f.id);
        return (
          <p key={f.id} className={cn("flex items-center gap-1.5 text-xs", gone ? "text-slate-400 line-through" : "text-slate-700")}>
            <Paperclip className="h-3 w-3 flex-shrink-0" />
            <span className="truncate">{f.filename}</span>
            <button
              type="button"
              onClick={() => setRemoved((r) => (gone ? r.filter((x) => x !== f.id) : [...r, f.id]))}
              aria-label={gone ? t("keepFile") : t("removeFile")}
              title={gone ? t("keepFile") : t("removeFile")}
              className="text-slate-400 hover:text-red-600"
            >
              {gone ? <Undo2 className="h-3 w-3" /> : <X className="h-3 w-3" />}
            </button>
          </p>
        );
      })}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onDone} disabled={edit.isPending} className="text-sm text-slate-500 hover:text-slate-700">
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={edit.isPending || (!body.trim() && kept.length === 0)}
          className="h-8 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {t("save")}
        </button>
      </div>
    </form>
  );
}

function Loading() {
  return (
    <div className="flex flex-1 items-center justify-center py-12 text-slate-300">
      <Loader2 className="h-5 w-5 animate-spin" />
    </div>
  );
}
