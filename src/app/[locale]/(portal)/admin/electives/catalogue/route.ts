import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getSuperAdminAuth } from "@/server/authz";
import { loadCatalogue } from "@/server/electives";

// The current catalogue in the upload format (edit it and upload it back).
export async function GET() {
  const auth = await getSuperAdminAuth();
  if (!auth) return new NextResponse("Forbidden", { status: 403 });

  const rows = (await loadCatalogue()).map((c) => ({
    "Μάθημα": c.name,
    "Κατηγορία": c.category,
    "Περίοδοι": c.periods,
    "Κατευθύνσεις": c.specs.join(", "),
  }));
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ "Μάθημα": "", "Κατηγορία": "", "Περίοδοι": "", "Κατευθύνσεις": "" }]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Επιλεγόμενα");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="katalogos_epilegomenwn.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
