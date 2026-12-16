"use client";

import { useState } from "react";
import { trpc } from "@/trpc/client";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import {
  Bell, FileWarning, CheckCircle2, CheckCheck, Clock, MessageSquare, ShieldAlert, UserPlus, Wrench, Pin, PinOff,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { AttachmentList } from "@/components/attachments/AttachmentLink";
import { relativeTime } from "@/lib/relativeTime";
import { fmtDisplayDateTime } from "@/lib/dates";

const TYPE_ICON: Record<string, React.ReactNode> = {
  REFERRAL_CREATED: <FileWarning className="w-5 h-5 text-amber-500" />,
  REFERRAL_RESOLVED: <CheckCircle2 className="w-5 h-5 text-green-500" />,
  STAFF_MESSAGE: <MessageSquare className="w-5 h-5 text-emerald-500" />,
  STAFF_CHAT: <MessageSquare className="w-5 h-5 text-emerald-500" />,
  SPECIAL_ED_UPDATE: <ShieldAlert className="w-5 h-5 text-amber-500" />,
  GUARDIAN_LINK: <UserPlus className="w-5 h-5 text-sky-500" />,
  MAINTENANCE_CREATED: <Wrench className="w-5 h-5 text-violet-500" />,
  MAINTENANCE_RESOLVED: <CheckCircle2 className="w-5 h-5 text-emerald-500" />,
  SUBSTITUTION_DUTY_UNCOVERED: <ShieldAlert className="w-5 h-5 text-amber-500" />,
};

type Item = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  linkUrl: string | null;
  noticedAt: Date | null;
  pinnedAt: Date | null;
  editedAt: Date | null;
  createdAt: Date;
  files: { id: string; filename: string; size: number }[];
};

/**
 * The reader's notifications: pending and noticed. With `canPin` (staff) they
 * can keep some in a section of their own on top, noticed or not.
 */
export function NotificationsBoard({ locale, canPin = false }: { locale: string; canPin?: boolean }) {
  const t = useTranslations("notifications");
  const tCommon = useTranslations("common");
  const tAuth = useTranslations("auth");

  const timeAgo = (date: Date | string) => {
    const r = relativeTime(date);
    return r.unit === "now"
      ? tCommon("timeAgoNow")
      : r.unit === "minutes"
        ? tCommon("timeAgoMinutes", { count: r.value })
        : r.unit === "hours"
          ? tCommon("timeAgoHours", { count: r.value })
          : tCommon("timeAgoDays", { count: r.value });
  };
  const router = useRouter();
  const [tab, setTab] = useState<"active" | "noticed">("active");

  // The server's TRPCError message is developer-facing English. Only the
  // deactivated-account case can realistically reach a parent, and it has a
  // written translation already; anything else keeps the raw text so a real
  // fault is not hidden behind a generic sentence.
  const errorText = (e: { data?: { code?: string } | null; message: string }) =>
    e.data?.code === "UNAUTHORIZED" ? tAuth("accountDisabled") : e.message;

  const { data, refetch, isLoading } = trpc.notifications.listPage.useQuery(undefined, {
    refetchInterval: 30_000,
  });

  const { mutate: markNoticed } = trpc.notifications.markNoticed.useMutation({
    onSuccess: () => refetch(),
    onError: (e) => toast.error(errorText(e)),
  });

  const { mutate: markAllNoticed, isPending: markingAll } = trpc.notifications.markAllNoticed.useMutation({
    onSuccess: () => {
      toast.success(t("allMarkedNoticed"));
      refetch();
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const { mutate: setPinned, isPending: pinning } = trpc.notifications.setPinned.useMutation({
    onSuccess: () => refetch(),
    onError: (e) => toast.error(errorText(e)),
  });

  const isPinned = (n: Item) => canPin && n.pinnedAt !== null;
  const all: Item[] = [...(data?.active ?? []), ...(data?.noticed ?? [])];
  const pinned = all.filter(isPinned).sort((a, b) => b.pinnedAt!.getTime() - a.pinnedAt!.getTime());
  const active = (data?.active ?? []).filter((n) => !isPinned(n));
  const noticed = (data?.noticed ?? []).filter((n) => !isPinned(n));

  const row = (n: Item) => (
    <div key={n.id} className={cn("flex items-start gap-4 px-5 py-4", n.noticedAt && !isPinned(n) && "opacity-70")}>
      <div className="flex-shrink-0 mt-0.5">{TYPE_ICON[n.type] ?? <Bell className="w-5 h-5 text-slate-400" />}</div>

      <div
        className={cn("flex-1 min-w-0", n.linkUrl && "cursor-pointer")}
        onClick={() => n.linkUrl && router.push(`/${locale}${n.linkUrl}`)}
      >
        <p className={cn("text-sm font-semibold", n.noticedAt ? "text-slate-700" : "text-slate-900")}>
          {n.title}
          {n.editedAt && <span className="ml-2 text-xs font-medium text-amber-700">{t("edited")}</span>}
        </p>
        {n.body && <p className={cn("text-sm mt-0.5", n.noticedAt ? "text-slate-400" : "text-slate-500")}>{n.body}</p>}
        {n.files.length > 0 && (
          <div onClick={(e) => e.stopPropagation()}>
            <AttachmentList files={n.files} className="mt-2" />
          </div>
        )}
        <p className="text-xs text-slate-400 mt-1 flex items-center gap-1">
          <Clock className="w-3 h-3" />
          {timeAgo(n.createdAt)}
        </p>
      </div>

      {canPin && (
        <button
          type="button"
          onClick={() => setPinned({ id: n.id, pinned: !n.pinnedAt })}
          disabled={pinning}
          aria-label={n.pinnedAt ? t("unpin") : t("pin")}
          title={n.pinnedAt ? t("unpin") : t("pin")}
          className={cn(
            "flex-shrink-0 p-1.5 rounded-lg hover:bg-slate-100 transition-colors touch-manipulation",
            n.pinnedAt ? "text-amber-600" : "text-slate-400 hover:text-slate-700",
          )}
        >
          {n.pinnedAt ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
        </button>
      )}

      {n.noticedAt ? (
        <div className="flex-shrink-0 text-right">
          <p className="text-xs text-slate-400 font-medium">{t("noticedAt")}</p>
          <p className="text-xs text-slate-500">{fmtDisplayDateTime(n.noticedAt)}</p>
        </div>
      ) : (
        <button
          onClick={() => markNoticed({ id: n.id })}
          className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700 text-slate-500 text-xs font-medium transition-colors touch-manipulation"
        >
          <CheckCheck className="w-3.5 h-3.5" />
          {t("markNoticed")}
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {pinned.length > 0 && (
        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">
            <Pin className="w-3.5 h-3.5" />
            {t("pinned", { count: pinned.length })}
          </h3>
          <div className="rounded-2xl border border-amber-200 bg-amber-50/40 overflow-hidden divide-y divide-amber-100">
            {pinned.map(row)}
          </div>
        </section>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-1 w-fit">
        <button
          onClick={() => setTab("active")}
          className={cn(
            "flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors",
            tab === "active"
              ? "bg-white text-slate-900 shadow-sm"
              : "text-slate-500 hover:text-slate-700"
          )}
        >
          {t("tabActive")}
          {active.length > 0 && (
            <span className="min-w-[20px] h-5 flex items-center justify-center rounded-full bg-amber-500 text-white text-[11px] font-bold px-1">
              {active.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setTab("noticed")}
          className={cn(
            "flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors",
            tab === "noticed"
              ? "bg-white text-slate-900 shadow-sm"
              : "text-slate-500 hover:text-slate-700"
          )}
        >
          {t("tabNoticed")}
        </button>
      </div>

      {/* Active tab */}
      {tab === "active" && (
        <div className="space-y-3">
          {active.length > 0 && (
            <div className="flex justify-end">
              <button
                onClick={() => markAllNoticed()}
                disabled={markingAll}
                className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 transition-colors"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                {t("markAllNoticed")}
              </button>
            </div>
          )}

          {isLoading ? (
            <div className="py-12 text-center text-slate-400 text-sm">{tCommon("loading")}</div>
          ) : active.length === 0 ? (
            <div className="rounded-2xl border border-slate-100 bg-slate-50 py-16 text-center">
              <Bell className="w-10 h-10 mx-auto text-slate-300 mb-3" />
              <p className="text-slate-400 text-sm">{t("noActive")}</p>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
              {active.map(row)}
            </div>
          )}
        </div>
      )}

      {/* Noticed tab */}
      {tab === "noticed" && (
        <div>
          {isLoading ? (
            <div className="py-12 text-center text-slate-400 text-sm">{tCommon("loading")}</div>
          ) : noticed.length === 0 ? (
            <div className="rounded-2xl border border-slate-100 bg-slate-50 py-16 text-center">
              <CheckCheck className="w-10 h-10 mx-auto text-slate-300 mb-3" />
              <p className="text-slate-400 text-sm">{t("noNoticed")}</p>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden divide-y divide-slate-100">
              {noticed.map(row)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
