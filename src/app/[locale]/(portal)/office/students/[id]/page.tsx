import { db } from "@/server/db";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ChevronLeft, MapPin, Phone, Pencil } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { AccessCodeCard } from "@/components/access/AccessCodeCard";
import { StudentTimetableCard } from "@/components/students/StudentTimetableCard";
import { SmsRecipientsCard } from "@/components/students/SmsRecipientsCard";
import { DeleteStudentCard } from "@/components/students/DeleteStudentCard";
import { pickQueryString } from "@/lib/listFilters";
import { LOCATE_KEYS } from "@/lib/studentSearch";
import { historyBlockers } from "@/lib/studentDelete";
import { loadStudentHistory } from "@/server/studentDelete";

export default async function OfficeStudentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ tab?: string; grade?: string; groupId?: string; q?: string }>;
}) {
  const { locale, id } = await params;

  // The list forwards its filters on every row link, so "back" returns to the
  // same pills and search rather than to a bare list.
  const backHref = `/${locale}/office/students${pickQueryString(await searchParams, LOCATE_KEYS)}`;

  const student = await db.studentProfile.findUnique({
    where: { id },
    include: {
      user: { select: { name: true, isActive: true } },
      group: { select: { name: true } },
      subjectGroups: { select: { groupId: true } },
      smsContacts: { orderBy: [{ isDefault: "desc" }, { active: "desc" }, { role: "asc" }] },
    },
  });
  if (!student) notFound();

  const history = await loadStudentHistory(id);

  const tNav = await getTranslations("nav");
  const tStudents = await getTranslations("adminStudents");

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={backHref}
          className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700 mb-3"
        >
          <ChevronLeft className="w-4 h-4" />
          {tNav("students")}
        </Link>
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">{student.user?.name ?? "—"}</h2>
            <p className="text-slate-500 text-sm mt-0.5 font-mono">{student.studentId}</p>
            {student.address && (
              <p className="text-slate-600 text-sm mt-1.5 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                {student.address}
              </p>
            )}
            {student.phone && (
              <p className="text-slate-600 text-sm mt-1.5 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                {tStudents("studentPhone")}:
                <a href={`tel:${student.phone}`} className="text-emerald-700 hover:underline">{student.phone}</a>
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {student.group && <Badge variant="outline" className="text-sm">{student.group.name}</Badge>}
            <Link
              href={`/${locale}/office/students/${id}/edit`}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-600 font-medium hover:bg-slate-50 transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />
              {tStudents("edit")}
            </Link>
          </div>
        </div>
      </div>

      <AccessCodeCard studentProfileId={id} />

      <StudentTimetableCard
        studentProfileId={id}
        homegroupId={student.groupId}
        groupIds={[...(student.groupId ? [student.groupId] : []), ...student.subjectGroups.map((sg) => sg.groupId)]}
      />

      <SmsRecipientsCard
        studentId={id}
        contacts={student.smsContacts}
        flagged={student.smsFlagged}
        flagReason={student.smsFlagReason}
      />

      <DeleteStudentCard
        studentProfileId={id}
        studentName={student.user?.name ?? student.studentId}
        registryNumber={student.studentId}
        isActive={student.user?.isActive ?? false}
        blockers={history ? historyBlockers(history) : []}
        listHref={`/${locale}/office/students`}
      />
    </div>
  );
}
