import { cn } from "@/lib/utils";
import type { ChosenCourse } from "@/lib/electives";
import { ElectivesPrintBar } from "./ElectivesPrintBar";

function CoursesTable({ title, list, rows, limit }: { title: string; list: ChosenCourse[]; rows: number; limit: number }) {
  const sum = list.reduce((s, c) => s + c.periods, 0);
  return (
    <table className="w-full border border-slate-400 text-[13px] border-collapse">
      <thead>
        <tr className="bg-slate-100">
          <th className="border border-slate-400 px-2 py-1.5 text-left" colSpan={2}>{title}</th>
          <th className="border border-slate-400 px-2 py-1.5 w-20 text-right">Ώρες</th>
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: rows }, (_, i) => {
          const c = list[i];
          return (
            <tr key={i}>
              <td className="border border-slate-400 px-2 py-1.5 w-24 text-slate-600">Μάθημα {i + 1}</td>
              <td className={cn("border border-slate-400 px-2 py-1.5", c?.periods === 1 && "font-bold")}>{c?.name ?? "—"}</td>
              <td className="border border-slate-400 px-2 py-1.5 text-right">{c ? `${c.periods} ώρ.` : ""}</td>
            </tr>
          );
        })}
        <tr className="font-semibold">
          <td className="border border-slate-400 px-2 py-1.5" colSpan={2}>Σύνολο περιόδων</td>
          <td className="border border-slate-400 px-2 py-1.5 text-right">{sum} / {limit}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * The official A4 «Δήλωση επιλεγόμενων μαθημάτων» a guardian signs and the
 * student hands in. Like the other official print documents it keeps the
 * DD/MM/YYYY date and its own Greek wording.
 */
export function ElectivesPrint({
  backHref,
  schoolName,
  schoolYear,
  student,
  spec,
  specGroup,
  limit,
  main,
  alt,
  submittedAt,
  submittedBy = null,
  deliveryNote,
  sample = false,
}: {
  backHref: string;
  schoolName: string | null;
  schoolYear: string;
  student: { name: string; registry: string; group: string };
  spec: string;
  specGroup: string;
  limit: number;
  main: ChosenCourse[];
  alt: ChosenCourse[];
  submittedAt: Date;
  /** «μαθητή/τρια» / «γονέα/κηδεμόνα (…)», when known. */
  submittedBy?: string | null;
  deliveryNote: string;
  /** The demonstration's printout: «ΔΕΙΓΜΑ» across the page. */
  sample?: boolean;
}) {
  const rows = Math.max(3, main.length, alt.length);
  const submitted = submittedAt.toLocaleString("el-GR", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Nicosia",
  });

  return (
    <>
      <ElectivesPrintBar backHref={backHref} />
      <div className="min-h-screen print:min-h-0 bg-white">
        <div className="relative max-w-3xl mx-auto px-10 py-8 print:max-w-none print:px-[15mm] print:py-[12mm] text-slate-900 space-y-5">
          {sample && (
            <p
              aria-hidden
              className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
            >
              <span className="-rotate-45 text-[110px] font-black tracking-widest text-red-600/25">ΔΕΙΓΜΑ</span>
            </p>
          )}
          <header className="text-center space-y-1">
            <p className="text-sm font-semibold tracking-wide">{schoolName ?? ""}</p>
            <h1 className="text-lg font-bold">Δήλωση επιλεγόμενων μαθημάτων Β΄ Έτους</h1>
            {schoolYear && <p className="text-sm">Σχολική χρονιά {schoolYear}</p>}
          </header>

          <div className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm border border-slate-300 rounded p-3">
            <p><span className="text-slate-500">Ονοματεπώνυμο: </span><span className="font-semibold">{student.name}</span></p>
            <p><span className="text-slate-500">Αρ. Μητρώου: </span><span className="font-semibold">{student.registry}</span></p>
            <p><span className="text-slate-500">Τμήμα: </span><span className="font-semibold">{student.group}</span></p>
            <p><span className="text-slate-500">Κατεύθυνση: </span><span className="font-semibold">{spec} ({specGroup})</span></p>
          </div>

          <CoursesTable title="Επιλογή μαθημάτων" list={main} rows={rows} limit={limit} />
          <CoursesTable title="Εναλλακτική επιλογή μαθημάτων" list={alt} rows={rows} limit={limit} />

          <p className="text-xs text-slate-500">Υποβλήθηκε ηλεκτρονικά: {submitted}{submittedBy && ` από ${submittedBy}`}</p>

          <div className="pt-4 space-y-10 text-sm">
            <p>Δηλώνω ότι έλαβα γνώση των επιλογών του/της μαθητή/τριας.</p>
            <div className="grid grid-cols-2 gap-16">
              <div>
                <div className="border-b border-slate-700 h-6" />
                <p className="mt-1 text-slate-600">Ημερομηνία</p>
              </div>
              <div>
                <div className="border-b border-slate-700 h-6" />
                <p className="mt-1 text-slate-600">Υπογραφή Κηδεμόνα</p>
              </div>
            </div>
          </div>

          {deliveryNote && <p className="pt-4 text-center text-xs text-slate-600">{deliveryNote}</p>}
        </div>
      </div>
      <style>{`
        @media print {
          @page { size: A4; margin: 0; }
          body { background: white !important; }
        }
      `}</style>
    </>
  );
}
