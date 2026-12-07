"use client";

import { useActionState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BellRing, Loader2, Lock, Save, Unlock, Upload } from "lucide-react";
import { DateInput } from "@/components/ui/date-input";
import { THEORETICAL_SPECS, type ElectivesConfig } from "@/lib/electives";
import {
  remindElectives,
  saveElectivesSettings,
  setElectivesOpen,
  uploadElectiveCatalogue,
  type CatalogueUploadResult,
  type ElectivesSettingsResult,
} from "./actions";

const INPUT =
  "h-9 w-full rounded-lg border border-slate-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500";

export function ElectivesSettingsForm({ config }: { config: ElectivesConfig }) {
  const t = useTranslations("electivesAdmin");
  const [result, action, pending] = useActionState<ElectivesSettingsResult | null, FormData>(saveElectivesSettings, null);

  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="text-slate-600">{t("schoolYear")}</span>
          <input name="schoolYear" defaultValue={config.schoolYear} placeholder="2027-2028" className={INPUT} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-slate-600">{t("deadline")}</span>
          <DateInput name="deadline" defaultValue={config.deadline ?? ""} className={INPUT} />
        </label>
      </div>
      <label className="block space-y-1 text-sm">
        <span className="text-slate-600">{t("deliveryNote")}</span>
        <input
          name="deliveryNote"
          defaultValue={config.deliveryNote}
          placeholder={t("deliveryNotePlaceholder")}
          className={INPUT}
        />
      </label>
      <div className="space-y-1 text-sm">
        <span className="text-slate-600">{t("limits")}</span>
        <div className="flex flex-wrap gap-3">
          {[...THEORETICAL_SPECS, "default"].map((k) => (
            <label key={k} className="flex items-center gap-2">
              <span className="text-slate-700 font-medium">{k === "default" ? t("limitOther") : k}</span>
              <input
                type="number"
                name={`limit_${k}`}
                min={1}
                max={40}
                defaultValue={config.limits[k] ?? config.limits.default}
                className="h-9 w-16 rounded-lg border border-slate-200 px-2 text-sm"
              />
            </label>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {t("save")}
        </button>
        {result?.ok && <span className="text-sm text-emerald-700">{t("saved")}</span>}
        {result?.ok === false && <span className="text-sm text-red-600">{t(`err_${result.error}`)}</span>}
      </div>
    </form>
  );
}

export function ElectivesOpenControls({ open, pending: pendingCount }: { open: boolean; pending: number }) {
  const t = useTranslations("electivesAdmin");
  const router = useRouter();
  const [busy, start] = useTransition();

  const toggle = () =>
    start(async () => {
      if (!open && !confirm(t("confirmOpen"))) return;
      const res = await setElectivesOpen(!open);
      if (res.ok) {
        toast.success(open ? t("closedToast") : t("openedToast", { count: res.notified }));
        router.refresh();
      } else toast.error(t(`err_${res.error}`));
    });

  const remind = () =>
    start(async () => {
      if (!confirm(t("confirmRemind", { count: pendingCount }))) return;
      const res = await remindElectives();
      if (res.ok) toast.success(t("remindedToast", { count: res.notified }));
      else toast.error(t(`err_${res.error}`));
    });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        className={
          open
            ? "inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            : "inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        }
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : open ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
        {open ? t("close") : t("open")}
      </button>
      {open && pendingCount > 0 && (
        <button
          type="button"
          onClick={remind}
          disabled={busy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-4 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
        >
          <BellRing className="h-4 w-4" />
          {t("remind", { count: pendingCount })}
        </button>
      )}
    </div>
  );
}

export function CatalogueUpload() {
  const t = useTranslations("electivesAdmin");
  const [result, action, pending] = useActionState<CatalogueUploadResult | null, FormData>(uploadElectiveCatalogue, null);

  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="file"
          name="file"
          accept=".xlsx,.xls"
          required
          className="text-sm file:mr-3 file:h-9 file:px-3 file:rounded-lg file:border file:border-slate-200 file:bg-white file:text-sm file:text-slate-700 hover:file:bg-slate-50"
        />
        <button
          type="submit"
          disabled={pending}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {t("upload")}
        </button>
      </div>
      <p className="text-xs text-slate-500">{t("uploadHint")}</p>
      {result?.ok === false && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{t(`err_${result.error}`)}</p>
      )}
      {result?.ok && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <p>{t("uploaded", { count: result.courses })}</p>
          {result.errors.length > 0 && (
            <p className="mt-1 text-amber-700">
              {t("badRows", {
                rows: result.errors.map((e) => `${e.row} (${t(`rowErr_${e.error}`)})`).join(", "),
              })}
            </p>
          )}
        </div>
      )}
    </form>
  );
}
