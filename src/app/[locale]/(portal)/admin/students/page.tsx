import { db } from "@/server/db";
import { getTranslations } from "next-intl/server";
import { getSuperAdminAuth } from "@/server/authz";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { GraduationCap, Search, Upload, UserCheck } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { pickQueryString } from "@/lib/listFilters";
import { suggestionList } from "@/lib/textSearch";
import { SuggestInput } from "@/components/SuggestInput";
import { StudentRow } from "./student-row";
import { GenerateAllCodesButton } from "./GenerateAllCodesButton";
import { PrintCodesControl } from "./PrintCodesControl";
import { ReissueLegacyCodesButton } from "./ReissueLegacyCodesButton";
import { isLegacyCode } from "@/lib/accessCode";
import { accountStatsByYear, percentOf } from "@/lib/accountStats";

export default async function StudentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ search?: string; grade?: string; groupId?: string; page?: string; status?: string; all?: string }>;
}) {
  const [{ locale }, { search, grade, groupId, page: pageStr, status, all }, adminAuth, t, tLocate] =
    await Promise.all([
      params,
      searchParams,
      getSuperAdminAuth(),
      getTranslations("adminStudents"),
      getTranslations("locate"),
    ]);

  const gradeNum = grade ? parseInt(grade) : undefined;
  // Inactive students (left the school, deactivated by the office or by a
  // student-file import) are listed only under their own pill.
  const showInactive = status === "inactive";
  // "Show all": the whole selection on one scrolling page instead of pages of 40.
  const showAll = all === "1";
  const page = showAll ? 1 : Math.max(1, parseInt(pageStr ?? "1"));
  const limit = 40;

  // Show table only when: all school (no grade filter), specific homegroup, or search active
  const showTable = !gradeNum || !!groupId || !!search || showInactive;

  const [homeroomGroups, allTotal, missingCodes, inactiveTotal, accountRows] = await Promise.all([
    gradeNum
      ? db.group.findMany({
          where: { grade: gradeNum, students: { some: {} } },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
    db.studentProfile.count({ where: { user: { isActive: true } } }),
    db.studentProfile.count({ where: { accessCode: { is: null }, user: { isActive: true } } }),
    db.studentProfile.count({ where: { user: { isActive: false } } }),
    // Active students' code redemption, for the per-year accounts card.
    db.studentProfile.findMany({
      where: { user: { isActive: true } },
      select: {
        group: { select: { grade: true } },
        accessCode: { select: { studentClaimedAt: true, guardianClaims: true } },
      },
    }),
  ]);
  const accountStats = accountStatsByYear(
    accountRows.map((r) => ({
      grade: r.group?.grade,
      studentClaimedAt: r.accessCode?.studentClaimedAt,
      guardianClaims: r.accessCode?.guardianClaims,
    })),
  );

  // Unused codes still in the old letters-and-digits format (re-issue button).
  const legacyUnused = adminAuth
    ? (await db.studentAccessCode.findMany({
        where: { studentClaimedAt: null, guardianClaims: 0 },
        select: { code: true },
      })).filter((c) => isLegacyCode(c.code)).length
    : 0;

  const where = {
    ...(groupId ? { groupId } : gradeNum ? { group: { grade: gradeNum } } : {}),
    user: {
      isActive: !showInactive,
      ...(search ? { name: { contains: search, mode: "insensitive" as const } } : {}),
    },
  };

  const [total, students] = showTable
    ? await Promise.all([
        db.studentProfile.count({ where }),
        db.studentProfile.findMany({
          where,
          include: {
            user: { select: { name: true, email: true, isActive: true } },
            group: true,
          },
          orderBy: !gradeNum && !groupId
            ? [{ group: { grade: "asc" } }, { group: { name: "asc" } }, { user: { name: "asc" } }]
            : { user: { name: "asc" } },
          ...(showAll ? {} : { skip: (page - 1) * limit, take: limit }),
        }),
      ])
    : [0, []];

  const totalPages = showAll ? 1 : Math.ceil(total / limit);

  // Autocomplete: student names scoped to the selected homegroup/year
  const suggestionRows = await db.studentProfile.findMany({
    where: {
      ...(groupId ? { groupId } : gradeNum ? { group: { grade: gradeNum } } : {}),
      user: { isActive: !showInactive },
    },
    select: { user: { select: { name: true } } },
  });
  const suggestions = suggestionList(suggestionRows.map((s) => s.user?.name));

  const buildHref = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = {
      grade: grade ?? "", groupId: groupId ?? "", search: search ?? "",
      status: showInactive ? "inactive" : "", all: showAll ? "1" : "", ...extra,
    };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `?${p.toString()}`;
  };

  // Current filters travel with each row link so the detail page's "Back to
  // students" returns to exactly this view (pills, search, page intact).
  const listFilters = pickQueryString(
    {
      grade, groupId, search, page: page > 1 ? String(page) : undefined,
      status: showInactive ? "inactive" : undefined, all: showAll ? "1" : undefined,
    },
    ["grade", "groupId", "search", "page", "status", "all"]
  );

  const selectedGroup = groupId ? homeroomGroups.find((g) => g.id === groupId) : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">{t("title")}</h2>
          <p className="text-slate-500 text-sm mt-1">{t("enrolledCount", { count: allTotal })}</p>
        </div>
        {adminAuth && (
          <div className="flex items-center gap-2 flex-wrap">
            <ReissueLegacyCodesButton count={legacyUnused} />
            <GenerateAllCodesButton missing={missingCodes} />
            <PrintCodesControl locale={locale} groups={homeroomGroups.map((g) => ({ id: g.id, name: g.name }))} />
            <Link
              href={`/${locale}/admin/students/import`}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50"
            >
              <Upload className="w-4 h-4" />
              {t("importStudents")}
            </Link>
            <Link
              href={`/${locale}/admin/students/enrollment`}
              className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700"
            >
              <Upload className="w-4 h-4" />
              {t("importEnrollment")}
            </Link>
          </div>
        )}
      </div>

      {/* Accounts per year: students who redeemed their code, and students
          with at least one guardian connected. */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <UserCheck className="w-4 h-4 text-emerald-600" />
            {t("accountsTitle")}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            {accountStats.map((y) => (
              <div key={y.grade} className="rounded-lg border border-slate-100 bg-slate-50/60 px-4 py-3 space-y-2">
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">
                  {tLocate("yearN", { n: y.grade })} · {t("studentCount", { count: y.students })}
                </p>
                {[
                  { label: t("accountsStudents"), n: y.studentAccounts },
                  { label: t("accountsGuardians"), n: y.withGuardian },
                ].map((row) => (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="text-slate-600">{row.label}</span>
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {row.n}/{y.students}
                        <span className="ml-1.5 text-xs font-normal text-slate-400">{percentOf(row.n, y.students)}%</span>
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${percentOf(row.n, y.students)}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Year selector */}
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">{tLocate("year")}</p>
        <div className="flex gap-2 flex-wrap">
          <Link
            href={buildHref({ grade: undefined, groupId: undefined, page: undefined })}
            className={cn(
              "h-9 px-5 rounded-xl text-sm font-medium border transition-colors",
              !gradeNum
                ? "bg-emerald-600 text-white border-emerald-600"
                : "bg-white text-slate-600 border-slate-200 hover:border-emerald-400 hover:text-emerald-700"
            )}
          >
            {t("allSchool")}
          </Link>
          {[1, 2, 3].map((g) => (
            <Link
              key={g}
              href={buildHref({ grade: String(g), groupId: undefined, page: undefined })}
              className={cn(
                "h-9 px-5 rounded-xl text-sm font-medium border transition-colors",
                gradeNum === g
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white text-slate-600 border-slate-200 hover:border-emerald-400 hover:text-emerald-700"
              )}
            >
              {tLocate("yearN", { n: g })}
            </Link>
          ))}
        </div>
      </div>

      {/* Status: active students by default; inactive ones only under this pill */}
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("status")}</p>
        <div className="flex gap-2 flex-wrap">
          <Link
            href={buildHref({ status: undefined, page: undefined })}
            className={cn(
              "h-9 px-4 rounded-xl text-sm font-medium border transition-colors inline-flex items-center",
              !showInactive
                ? "bg-emerald-600 text-white border-emerald-600"
                : "bg-white text-slate-600 border-slate-200 hover:border-emerald-400 hover:text-emerald-700"
            )}
          >
            {t("activePill")}
            <span className="ml-1.5 text-xs opacity-70">{allTotal}</span>
          </Link>
          <Link
            href={buildHref({ status: "inactive", page: undefined })}
            className={cn(
              "h-9 px-4 rounded-xl text-sm font-medium border transition-colors inline-flex items-center",
              showInactive
                ? "bg-red-600 text-white border-red-600"
                : "bg-white text-slate-600 border-slate-200 hover:border-red-300 hover:text-red-700"
            )}
          >
            {t("inactivePill")}
            <span className="ml-1.5 text-xs opacity-70">{inactiveTotal}</span>
          </Link>
        </div>
      </div>

      {/* Homegroup selector */}
      {gradeNum && homeroomGroups.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("homegroupLabel")}</p>
          <div className="flex gap-2 flex-wrap">
            {homeroomGroups.map((g) => (
              <Link
                key={g.id}
                href={buildHref({ groupId: g.id === groupId ? undefined : g.id, page: undefined })}
                className={cn(
                  "h-9 px-4 rounded-xl text-sm font-medium border transition-colors",
                  groupId === g.id
                    ? "bg-slate-800 text-white border-slate-800"
                    : "bg-white text-slate-600 border-slate-200 hover:border-slate-400 hover:text-slate-800"
                )}
              >
                {g.name}
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Search */}
      <form method="GET" className="flex gap-2">
        {gradeNum && <input type="hidden" name="grade" value={gradeNum} />}
        {groupId && <input type="hidden" name="groupId" value={groupId} />}
        {showInactive && <input type="hidden" name="status" value="inactive" />}
        {showAll && <input type="hidden" name="all" value="1" />}
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <SuggestInput
            name="search"
            defaultValue={search}
            placeholder={t("searchPlaceholder")}
            suggestions={suggestions}
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        {search && (
          <Link
            href={buildHref({ search: undefined, page: undefined })}
            className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-400 hover:text-slate-700 flex items-center"
          >
            {t("clear")}
          </Link>
        )}
      </form>

      {/* Results label + Table — only when a homegroup or All school is selected */}
      {!showTable && (
        <p className="text-sm text-slate-400 py-4 text-center">{t("selectHomegroup")}</p>
      )}

      {showTable && (
      <p className="text-sm text-slate-500">
        {selectedGroup ? (
          <><span className="font-medium text-slate-700">{selectedGroup.name}</span> · </>
        ) : gradeNum ? (
          <><span className="font-medium text-slate-700">{t(`grade${gradeNum as 1 | 2 | 3}`)}</span> · </>
        ) : null}
        {t(showInactive ? "inactiveCount" : "studentCount", { count: total })}
        {search && <> {t("matchingSearch", { count: total, search })}</>}
        {(showAll || totalPages > 1) && (
          <>
            {" · "}
            <Link
              href={buildHref({ all: showAll ? undefined : "1", page: undefined })}
              className="font-medium text-emerald-700 hover:text-emerald-800"
            >
              {showAll ? t("showPaged") : t("showAll", { count: total })}
            </Link>
          </>
        )}
      </p>
      )}

      {showTable && (
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="border-b border-slate-100">
                <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("name")}</th>
                <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("studentIdLabel")}</th>
                {!groupId && <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("group")}</th>}
                <th className="text-left px-5 py-3 text-xs font-semibold text-slate-400 uppercase tracking-wide">{t("status")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {students.map((s) => (
                <StudentRow key={s.id} href={`/${locale}/admin/students/${s.id}${listFilters}`}>
                  <td className="px-5 py-3 font-medium text-slate-900">{s.user?.name}</td>
                  <td className="px-5 py-3 text-slate-500 font-mono text-xs">{s.studentId}</td>
                  {!groupId && (
                    <td className="px-5 py-3">
                      {s.group
                        ? <Badge variant="outline" className="text-xs">{s.group.name}</Badge>
                        : <span className="text-slate-300">—</span>}
                    </td>
                  )}
                  <td className="px-5 py-3">
                    <Badge
                      variant="outline"
                      className={s.user.isActive
                        ? "bg-green-50 text-green-700 border-green-200 text-xs"
                        : "bg-red-50 text-red-700 border-red-200 text-xs"}
                    >
                      {s.user.isActive ? t("active") : t("inactive")}
                    </Badge>
                  </td>
                </StudentRow>
              ))}
              {students.length === 0 && (
                <tr>
                  <td colSpan={groupId ? 3 : 4} className="px-5 py-16 text-center text-slate-400">
                    <GraduationCap className="w-10 h-10 mx-auto mb-2 opacity-30" />
                    {t("noStudentsFound")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
      )}

      {/* Pagination */}
      {showTable && totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-slate-600">
          <span>{t("pageOf", { page, totalPages })}</span>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={buildHref({ page: String(page - 1) })}
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">
                {t("previous")}
              </Link>
            )}
            {page < totalPages && (
              <Link href={buildHref({ page: String(page + 1) })}
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50">
                {t("next")}
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
