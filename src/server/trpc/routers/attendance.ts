import { z } from "zod";
import { createTRPCRouter, staffProcedure, managementProcedure } from "../init";
import { TRPCError } from "@trpc/server";
import { lessonKindForHomegroup, lessonKindForSlot, lessonTeacherNameFor } from "@/lib/attendanceLesson";
import { permitByStudent, permitLinkFor } from "@/lib/exitPermit";
import { utcMidnight } from "@/lib/dates";
import { writeAudit } from "@/server/audit";
import { getAttendanceLockConfig, getSchoolYear } from "@/lib/schoolConfig";
import { isWithinSchoolYear } from "@/lib/schoolYear";
import { getPendingAttendance, type PendingLesson } from "@/server/attendanceLock";
import { sendAbsenceSms } from "@/server/absenceSms";
import { getSpecialDayForDate, getHomegroupMeetingForDate } from "@/lib/calendar";
import { canAddLesson } from "@/lib/addedLesson";
import { coversPeriod } from "@/lib/transcribers";

const OUT_OF_YEAR_MSG = "Η ημερομηνία είναι εκτός των ορίων του σχολικού έτους.";
const NO_HOMEGROUP_PERIOD_MSG = "Δεν υπάρχει Υπευθυνότητα Τμήματος σε αυτή την ημέρα και περίοδο.";
const REMOVED_LESSON_MSG = "Το μάθημα αυτό δεν υπάρχει πλέον στο ωρολόγιο πρόγραμμα. Ανανεώστε τη σελίδα.";
const NOT_MY_COURSE_MSG = "Μπορείτε να καταχωρίσετε μόνο δικό σας μάθημα με δικό σας τμήμα.";

export const attendanceRouter = createTRPCRouter({
  // Attendance-completion lock status for the current teacher. Drives the
  // client guard that blocks the portal until past lessons are recorded.
  lockStatus: staffProcedure.query(async ({ ctx }) => {
    const config = await getAttendanceLockConfig();
    if (!config.enabled) return { locked: false, pending: [] as PendingLesson[] };
    const staff = await ctx.db.staffProfile.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!staff) return { locked: false, pending: [] as PendingLesson[] };
    const pending = await getPendingAttendance(staff.id, config.window);
    return { locked: pending.length > 0, pending };
  }),

  // Mark attendance for a timetable slot on a given date
  markAttendance: staffProcedure
    .input(
      z.object({
        records: z.array(
          z.object({
            studentId: z.string(),
            timetableSlotId: z.string(),
            date: z.string(), // ISO date string
            status: z.enum(["PRESENT", "ABSENT", "LATE"]),
            minutesDelayed: z.number().int().min(0).default(0),
          })
        ),
        // «Δικό μου μάθημα»: the register is on another teacher's slot, but the
        // lesson held was this subject of mine with that (my own) group.
        addedCourseId: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const staff = await ctx.db.staffProfile.findUnique({
        where: { userId: ctx.session.user.id },
      });
      if (!staff) throw new TRPCError({ code: "NOT_FOUND" });

      // Reject any record dated outside the school year / active term.
      const ranges = await getSchoolYear();
      for (const r of input.records) {
        if (!isWithinSchoolYear(utcMidnight(r.date), ranges)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: OUT_OF_YEAR_MSG });
        }
      }

      // Fetch the delay threshold global setting
      const thresholdSetting = await ctx.db.globalSetting.findUnique({
        where: { key: "delay_threshold_minutes" },
      });
      const threshold = thresholdSetting ? parseInt(thresholdSetting.value) : 15;

      const date = new Date(input.records[0]?.date ?? new Date());

      const slot = await ctx.db.timetableSlot.findFirst({
        where: { id: input.records[0]?.timetableSlotId },
      });

      // Lists only offer current lessons (db.ts filters removed ones), but a page
      // left open across a timetable re-import can still post a removed lesson.
      const slotIds = [...new Set(input.records.map((r) => r.timetableSlotId))];
      if (slotIds.length > 0) {
        const current = await ctx.db.timetableSlot.count({ where: { id: { in: slotIds } } });
        if (current !== slotIds.length) {
          throw new TRPCError({ code: "BAD_REQUEST", message: REMOVED_LESSON_MSG });
        }
      }

      const lessonFacts = new Map(
        (
          await ctx.db.timetableSlot.findMany({
            where: { id: { in: slotIds } },
            select: {
              id: true,
              courseId: true,
              staffId: true,
              staffName: true,
              staff: { select: { scheduleName: true } },
            },
          })
        ).map((l) => [l.id, l]),
      );

      // «Δικό μου μάθημα» only on someone else's lesson, with a subject I teach
      // that group (one slot, so the whole register is the same lesson).
      const addedCourseId = input.addedCourseId;
      if (addedCourseId) {
        if (!slot || slot.staffId === staff.id || slotIds.length !== 1) {
          throw new TRPCError({ code: "BAD_REQUEST", message: NOT_MY_COURSE_MSG });
        }
        const mySlots = await ctx.db.timetableSlot.findMany({
          where: { staffId: staff.id, groupId: slot.groupId },
          select: { staffId: true, groupId: true, courseId: true, course: { select: { name: true } } },
        });
        const teaching = mySlots.map((m) => ({ ...m, courseName: m.course.name }));
        if (!canAddLesson(teaching, staff.id, slot.groupId, addedCourseId)) {
          throw new TRPCError({ code: "FORBIDDEN", message: NOT_MY_COURSE_MSG });
        }
      }

      // «Μεταγραφή»: I am the transcriber of every student on this register, for
      // a test of this group covering this period. The rows record those
      // students only — never the class register, a cover or an added lesson.
      const transcribed = slot
        ? new Set(
            (
              await ctx.db.testTranscriber.findMany({
                where: {
                  staffId: staff.id,
                  studentId: { in: input.records.map((r) => r.studentId) },
                  test: { groupId: slot.groupId, date: utcMidnight(input.records[0]!.date) },
                },
                select: { studentId: true, test: { select: { period: true, periodCount: true } } },
              })
            )
              .filter((x) => coversPeriod(x.test, slot.period))
              .map((x) => x.studentId),
          )
        : new Set<string>();
      const isTranscription =
        slotIds.length === 1 && input.records.length > 0 && input.records.every((r) => transcribed.has(r.studentId));

      // Ad-hoc claim visibility: marking a slot that is neither mine nor a
      // finalized-substitution assignment is an Αναπλήρωση (or my own lesson in its
      // place) — leave an audit trail so management can trace who took which class.
      if (slot && slot.staffId !== staff.id && !isTranscription) {
        const assignment = await ctx.db.substitutionPlanEntry.findFirst({
          where: {
            plan: { date: utcMidnight(input.records[0]!.date), status: "FINAL" },
            timetableSlotId: slot.id,
          },
          select: { id: true },
        });
        if (!assignment) {
          await writeAudit({
            userId: ctx.session.user.id,
            action: addedCourseId ? "attendance.addedLesson" : "attendance.claimMark",
            resource: "timetableSlot",
            resourceId: slot.id,
            details: {
              groupId: slot.groupId,
              period: slot.period,
              date: input.records[0]!.date,
              ...(addedCourseId ? { courseId: addedCourseId } : {}),
            },
          });
        }
      }

      // Active exit permits covering this date/period — link the absence so the
      // office admin sees it was part of an Άδεια Εξόδου.
      const permits = slot
        ? await ctx.db.exitPermit.findMany({
            where: {
              date,
              active: true,
              studentId: { in: input.records.map((r) => r.studentId) },
            },
          })
        : [];
      const permitFor = slot ? permitByStudent(permits, date, slot.period) : {};

      const upserted = await ctx.db.$transaction(async (tx) => {
        // The subject taught on this slot and date: mine for «Δικό μου μάθημα»,
        // the timetable's otherwise (a later plain Αναπλήρωση undoes an earlier one).
        if (slot && slot.staffId !== staff.id && input.records.length > 0 && !isTranscription) {
          const lessonDate = utcMidnight(input.records[0]!.date);
          if (addedCourseId) {
            await tx.addedLesson.upsert({
              where: { timetableSlotId_date: { timetableSlotId: slot.id, date: lessonDate } },
              create: { timetableSlotId: slot.id, date: lessonDate, staffId: staff.id, courseId: addedCourseId },
              update: { staffId: staff.id, courseId: addedCourseId },
            });
          } else {
            await tx.addedLesson.deleteMany({ where: { timetableSlotId: slot.id, date: lessonDate } });
          }
        }
        return Promise.all(input.records.map((r) => {
          const isAutoAbsent = r.minutesDelayed > threshold;
          const status = isAutoAbsent ? "ABSENT" : r.status;
          const exitPermitId = permitLinkFor(status, permitFor[r.studentId]);
          const lesson = lessonFacts.get(r.timetableSlotId);
          const courseId = addedCourseId ?? lesson?.courseId ?? null;
          const lessonKind = isTranscription
            ? "LESSON"
            : lessonKindForSlot({
                markerStaffId: staff.id,
                slotStaffId: lesson?.staffId ?? null,
                addedLesson: !!addedCourseId,
              });
          const lessonTeacherName = lessonTeacherNameFor({
            markerStaffId: staff.id,
            slotStaffId: lesson?.staffId ?? null,
            slotStaffName: lesson?.staffName ?? null,
            linkedScheduleName: lesson?.staff?.scheduleName,
          });

          return tx.attendance.upsert({
            where: {
              studentId_timetableSlotId_date: {
                studentId: r.studentId,
                timetableSlotId: r.timetableSlotId,
                date: new Date(r.date),
              },
            },
            create: {
              studentId: r.studentId,
              timetableSlotId: r.timetableSlotId,
              staffId: staff.id,
              date: new Date(r.date),
              status,
              minutesDelayed: r.minutesDelayed,
              isAutoAbsent,
              exitPermitId,
              courseId,
              lessonKind,
              lessonTeacherName,
              transcriberMarked: isTranscription,
            },
            update: {
              status,
              minutesDelayed: r.minutesDelayed,
              isAutoAbsent,
              staffId: staff.id,
              exitPermitId,
              courseId,
              lessonKind,
              lessonTeacherName,
              // The teacher's register now owns this row, however it was created.
              permitPremarked: false,
              transcriberMarked: isTranscription,
            },
          });
        }));
      });

      // Notify parents of a first-period absence. Never allowed to fail the
      // save: a register must record even when the gateway is unreachable.
      if (slot?.period === 1) {
        await sendAbsenceSms(upserted, ctx.session.user.id);
      }

      return upserted;
    }),

  // Homegroup register — «Υπευθυνότητα Τμήματος» (inserted or replacing
  // period) or an excursion day (P1). No timetable slot. Any teacher may take
  // it (e.g. covering an absent homegroup teacher); anyone other than the
  // homegroup's own staff leaves an audit trail.
  markIntercalaryAttendance: staffProcedure
    .input(
      z.object({
        groupId: z.string(),
        period: z.number().int(),
        date: z.string(),
        records: z.array(
          z.object({
            studentId: z.string(),
            status: z.enum(["PRESENT", "ABSENT", "LATE"]),
            minutesDelayed: z.number().int().min(0).default(0),
          })
        ),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const staff = await ctx.db.staffProfile.findUnique({
        where: { userId: ctx.session.user.id },
      });
      if (!staff) throw new TRPCError({ code: "NOT_FOUND" });

      // Reject dates outside the school year / active term.
      const ranges = await getSchoolYear();
      if (!isWithinSchoolYear(utcMidnight(input.date), ranges)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: OUT_OF_YEAR_MSG });
      }

      // Only on a real homegroup-period day, at its meeting period (or P1 of an excursion).
      const day = utcMidnight(input.date);
      const isExcursion = (await getSpecialDayForDate(day)) === "EXCURSION";
      const meeting = isExcursion ? null : await getHomegroupMeetingForDate(day);
      if (isExcursion ? input.period !== 1 : !meeting?.periods.includes(input.period)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: NO_HOMEGROUP_PERIOD_MSG });
      }

      const group = await ctx.db.group.findUnique({
        where: { id: input.groupId },
        select: { homeroomTeacherId: true, homeroomHeadteacherId: true, counselorId: true },
      });
      if (!group) throw new TRPCError({ code: "NOT_FOUND" });
      const ownStaff = [group.homeroomTeacherId, group.homeroomHeadteacherId, group.counselorId];
      const homegroupLessonKind = lessonKindForHomegroup(staff.id, ownStaff);
      if (!ownStaff.includes(staff.id)) {
        await writeAudit({
          userId: ctx.session.user.id,
          action: "attendance.claimHomegroup",
          resource: "group",
          resourceId: input.groupId,
          details: { period: input.period, date: input.date, excursion: isExcursion },
        });
      }

      const thresholdSetting = await ctx.db.globalSetting.findUnique({
        where: { key: "delay_threshold_minutes" },
      });
      const threshold = thresholdSetting ? parseInt(thresholdSetting.value) : 15;

      const dateObj = new Date(input.date);

      // Link absences to a covering exit permit (Άδεια Εξόδου)
      const permits = await ctx.db.exitPermit.findMany({
        where: {
          date: dateObj,
          active: true,
          studentId: { in: input.records.map((r) => r.studentId) },
        },
      });
      const permitFor = permitByStudent(permits, dateObj, input.period);

      await ctx.db.$transaction(
        input.records.map((r) => {
          const isAutoAbsent = r.minutesDelayed > threshold;
          const status = isAutoAbsent ? "ABSENT" : r.status;
          const exitPermitId = permitLinkFor(status, permitFor[r.studentId]);

          return ctx.db.attendance.upsert({
            where: {
              studentId_intercalaryGroupId_intercalaryPeriod_date: {
                studentId: r.studentId,
                intercalaryGroupId: input.groupId,
                intercalaryPeriod: input.period,
                date: dateObj,
              },
            },
            create: {
              studentId: r.studentId,
              staffId: staff.id,
              date: dateObj,
              status,
              minutesDelayed: r.minutesDelayed,
              isAutoAbsent,
              intercalaryGroupId: input.groupId,
              intercalaryPeriod: input.period,
              exitPermitId,
              lessonKind: homegroupLessonKind,
            },
            update: {
              status,
              minutesDelayed: r.minutesDelayed,
              isAutoAbsent,
              staffId: staff.id,
              exitPermitId,
              lessonKind: homegroupLessonKind,
              // The teacher's register now owns this row, however it was created.
              permitPremarked: false,
            },
          });
        })
      );

      return { success: true };
    }),

  // Get today's absence report for headteachers/admins
  dailyAbsenceReport: managementProcedure
    .input(z.object({ date: z.string().optional() }))
    .query(async ({ ctx, input }) => {
      const date = input.date ? new Date(input.date) : new Date();
      date.setHours(0, 0, 0, 0);

      return ctx.db.attendance.findMany({
        where: {
          date,
          OR: [{ status: "ABSENT" }, { isAutoAbsent: true }],
        },
        include: {
          student: {
            include: {
              user: { select: { name: true, email: true } },
              group: true,
            },
          },
          timetableSlot: {
            include: { course: true },
          },
        },
        orderBy: [
          { student: { group: { name: "asc" } } },
          { timetableSlot: { period: "asc" } },
        ],
      });
    }),

  // Locate a student right now (Dynamic Location Engine)
  locateStudent: staffProcedure
    .input(z.object({ studentId: z.string() }))
    .query(async ({ ctx, input }) => {
      const now = new Date();
      const today = new Date(now);
      today.setHours(0, 0, 0, 0);
      const dayOfWeek = now.getDay(); // 0=Sun, 1=Mon…
      // Rough current period based on time (school must configure period times globally)
      const hour = now.getHours();
      const minute = now.getMinutes();
      const totalMinutes = hour * 60 + minute;

      // Priority 1: Active exit permit for today (covers fromPeriod → end of day)
      const permit = await ctx.db.exitPermit.findFirst({
        where: {
          studentId: input.studentId,
          active: true,
          date: utcMidnight(now),
        },
      });
      if (permit) {
        return { status: "OFF_SITE" as const, reason: permit.reason };
      }

      // Priority 2: Activity in current period
      // Simplified: find any activity today that covers a period overlapping now
      const activity = await ctx.db.activityParticipant.findFirst({
        where: {
          studentId: input.studentId,
          activity: { date: today },
        },
        include: { activity: true },
      });
      if (activity) {
        return {
          status: "AT_ACTIVITY" as const,
          activityName: activity.activity.name,
          location: activity.activity.location,
        };
      }

      // Priority 3: Timetable
      const slot = await ctx.db.timetableSlot.findFirst({
        where: {
          dayOfWeek,
          group: {
            students: { some: { id: input.studentId } },
          },
        },
        include: {
          course: true,
          staff: { include: { user: { select: { name: true } } } },
        },
        orderBy: { period: "asc" },
      });

      if (slot) {
        return {
          status: "IN_CLASS" as const,
          room: slot.room,
          course: slot.course.name,
          teacher: slot.staff?.scheduleName ?? slot.staffName ?? slot.staff?.user?.name ?? null,
          period: slot.period,
        };
      }

      return { status: "UNKNOWN" as const };
    }),
});
