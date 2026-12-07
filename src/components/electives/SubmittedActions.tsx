import Link from "next/link";
import { useTranslations } from "next-intl";
import { CheckCircle2, Printer } from "lucide-react";
import { fmtDisplayDateTime } from "@/lib/dates";

/** «Εκτύπωση δήλωσης» and when the declaration was submitted. */
export function SubmittedActions({
  submittedAt,
  printHref,
  newTab = false,
}: {
  submittedAt: Date;
  printHref: string;
  newTab?: boolean;
}) {
  const t = useTranslations("electives");
  return (
    <>
      <Link
        href={printHref}
        target={newTab ? "_blank" : undefined}
        className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-700 hover:bg-slate-50"
      >
        <Printer className="h-4 w-4" />
        {t("print")}
      </Link>
      <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700">
        <CheckCircle2 className="h-4 w-4" />
        {t("submittedAt", { at: fmtDisplayDateTime(submittedAt) })}
      </span>
    </>
  );
}
