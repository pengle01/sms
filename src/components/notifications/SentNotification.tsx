"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CheckCheck, Loader2, Paperclip, Pencil, Undo2, X } from "lucide-react";
import { AttachmentPicker, uploadAttachments } from "@/components/attachments/AttachmentPicker";
import { cn } from "@/lib/utils";
import { editStaffNotification } from "./staff-notify-actions";

const FIELD =
  "w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500";

/**
 * One message in the sender's history, with a pencil to edit it. Saving sends
 * every recipient a new notification in place of the one they have.
 */
export function SentNotification({
  id,
  title,
  body,
  files,
  sentAt,
  edited,
  seen,
  total,
}: {
  id: string;
  title: string;
  body: string;
  files: { id: string; filename: string }[];
  sentAt: string;
  edited: boolean;
  seen: number;
  total: number;
}) {
  const t = useTranslations("staffNotify");
  const ta = useTranslations("attachments");
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [added, setAdded] = useState<File[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, start] = useTransition();

  const close = () => {
    setEditing(false);
    setAdded([]);
    setRemoved([]);
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    start(async () => {
      // Uploaded first: a server action can't carry files this large.
      const fileIds = await uploadAttachments(added, "notification", ta);
      if (fileIds === null) return;
      for (const f of fileIds) formData.append("fileId", f);
      for (const f of files) if (!removed.includes(f.id)) formData.append("keepFileId", f.id);
      const r = await editStaffNotification(id, formData);
      if (!r.ok) {
        toast.error(t(`err_${r.error}`));
        return;
      }
      if (r.recipients > 0) toast.success(t("edited", { count: r.recipients }));
      else toast.info(t("editUnchanged"));
      close();
      router.refresh();
    });
  };

  if (editing) {
    return (
      <form onSubmit={onSubmit} className="my-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <input name="title" required defaultValue={title} aria-label={t("fieldTitle")} className={FIELD} />
        <textarea name="body" required rows={4} defaultValue={body} aria-label={t("fieldMessage")} className={FIELD} />
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {files.map((f) => {
              const gone = removed.includes(f.id);
              return (
                <li
                  key={f.id}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1 text-xs",
                    gone ? "text-slate-400 line-through" : "bg-white text-slate-700",
                  )}
                >
                  <Paperclip className="w-3 h-3" />
                  {f.filename}
                  <button
                    type="button"
                    onClick={() => setRemoved((r) => (gone ? r.filter((x) => x !== f.id) : [...r, f.id]))}
                    aria-label={gone ? t("keepFile") : t("removeFile")}
                    title={gone ? t("keepFile") : t("removeFile")}
                    className="text-slate-400 hover:text-red-500"
                  >
                    {gone ? <Undo2 className="w-3 h-3" /> : <X className="w-3 h-3" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <AttachmentPicker files={added} onChange={setAdded} />
        <p className="text-xs text-slate-500">{t("editHint", { count: total })}</p>
        <div className="flex items-center justify-end gap-3">
          <button type="button" onClick={close} disabled={busy} className="text-sm text-slate-500 hover:text-slate-700">
            {t("cancelEdit")}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-60"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {t("saveEdit")}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex items-center gap-3 py-3">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-slate-900 truncate">{title}</p>
        <p className="text-xs text-slate-400">
          {sentAt}
          {edited && <span className="ml-2 font-medium text-amber-700">{t("editedBadge")}</span>}
        </p>
      </div>
      <span
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold flex-shrink-0",
          seen === total ? "bg-green-50 text-green-700 border-green-200" : "bg-slate-50 text-slate-500 border-slate-200",
        )}
      >
        <CheckCheck className="w-3.5 h-3.5" />
        {t("readOf", { seen, total })}
      </span>
      <button
        type="button"
        onClick={() => setEditing(true)}
        aria-label={t("edit")}
        title={t("edit")}
        className="p-1 text-slate-400 hover:text-emerald-700 transition-colors"
      >
        <Pencil className="w-4 h-4" />
      </button>
    </div>
  );
}
