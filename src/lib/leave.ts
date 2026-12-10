import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "./db";
import { dateDay } from "./ops-metrics";
import { todayUtc } from "./org";
import { elapsedHours, type TaskStatus } from "./tasks";
import { loadWorkCalendar } from "./work-calendar";
import { addDays, addWorkingDays, formatClock, leaveDays, leaveSpanOf, type LeaveSpan, type WorkCalendar } from "./work-clock";

// Time off and different hours (UI handoff, Dec 2026: Leave.html, LeaveRequests.html). A request changes nothing until
// an admin approves it. Approving time off pauses the person's clock on those days (the calendar reads approved
// leave), keeps each task due while they're away with a later due date or hands it to someone else, as planned, and
// sends reviews waiting on them to their backup reviewer. Approving different hours adds custom hours. Undo puts
// everything back. Reviews go back to the person once their leave is over (restoreReviewersAfterLeave).

/** Tasks still with the assignee: these are planned for when they go on leave. */
export const PLANNABLE: TaskStatus[] = ["PIPELINE", "IN_PROGRESS", "ON_HOLD", "REJECTED"];
/** Tasks a reviewer can be waiting on. */
const NOT_DONE: TaskStatus[] = ["PIPELINE", "IN_PROGRESS", "ON_HOLD", "REJECTED", "PENDING_APPROVAL", "CLIENT_REVIEW"];

export type LeaveDates = LeaveSpan;
export type PlanChoice = "keep" | string; // "keep" or the id of the person who takes the task

/** The working days a leave covers, at least one (a due date moves by this much when the task is kept). */
export const shiftDays = (cal: WorkCalendar, l: LeaveDates) => Math.max(1, leaveDays(cal, l));

/** A person's tasks due from the first day off to the first working day back. */
export async function tasksDueWhileAway(userId: string, l: LeaveDates, cal: WorkCalendar) {
  const back = addWorkingDays(cal, l.to, 1);
  return db.task.findMany({
    where: { assigneeId: userId, status: { in: PLANNABLE }, deadline: { gte: new Date(`${l.from}T00:00:00Z`), lte: new Date(`${back}T00:00:00Z`) } },
    orderBy: [{ deadline: "asc" }, { code: "asc" }],
    select: { id: true, code: true, title: true, deadline: true, projectId: true },
  });
}

/** Open tasks per person (shown as "4 open" when handing a task over; the lowest is "suggested"). */
export async function openTaskCounts(): Promise<Map<string, number>> {
  const rows = await db.task.groupBy({ by: ["assigneeId"], where: { status: { in: PLANNABLE } }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.assigneeId, r._count._all]));
}

/** The person with the fewest open tasks, other than `except`. */
export function suggestedPerson(people: { id: string }[], counts: Map<string, number>, except: string): string | null {
  const pool = people.filter((p) => p.id !== except);
  if (!pool.length) return null;
  return pool.reduce((best, p) => ((counts.get(p.id) ?? 0) < (counts.get(best.id) ?? 0) ? p : best)).id;
}

type Applied = {
  tasks: { id: string; assigneeId: string; status: TaskStatus; deadline: string | null; reviewerId: string | null; handedTo: string | null }[];
  reviewers: { id: string; reviewerId: string | null }[]; // tasks whose reviews moved to the backup
  customHoursId?: string;
};

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** Approve a request. Runs in one transaction; the result says what happened, for the admin's confirmation line. */
export async function approveLeave(requestId: string, adminId: string, planOverride?: Record<string, PlanChoice>) {
  const req = await db.leaveRequest.findUniqueOrThrow({ where: { id: requestId }, include: { user: { select: { name: true } } } });
  if (req.status !== "PENDING") return;
  const cal = await loadWorkCalendar();
  const applied: Applied = { tasks: [], reviewers: [] };
  const now = new Date();

  if (req.kind === "HOURS") {
    await db.$transaction(async (tx) => {
      const hours = await tx.customHours.create({ data: { userId: req.userId, startTime: req.startTime!, endTime: req.endTime!, fromDate: req.fromDate, untilDate: req.toDate } });
      applied.customHoursId = hours.id;
      await tx.leaveRequest.update({ where: { id: req.id }, data: { status: "APPROVED", decidedById: adminId, decidedAt: now, applied: applied as unknown as Prisma.InputJsonValue } });
    });
    return;
  }

  const dates: LeaveDates = leaveSpanOf(req);
  const plan = { ...((req.plan ?? {}) as Record<string, PlanChoice>), ...(planOverride ?? {}) };
  const due = await tasksDueWhileAway(req.userId, dates, cal);
  const shift = shiftDays(cal, dates);
  const people = new Map((await db.user.findMany({ where: { status: "ACTIVE" }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));

  await db.$transaction(async (tx) => {
    for (const t of due) {
      const full = await tx.task.findUniqueOrThrow({ where: { id: t.id } });
      const choice = plan[t.id] ?? "keep";
      const before = { id: t.id, assigneeId: full.assigneeId, status: full.status, deadline: full.deadline ? dateDay(full.deadline) : null, reviewerId: full.reviewerId };
      if (choice !== "keep" && people.has(choice) && choice !== req.userId) {
        // Hand it over, as Tasks' assignee change does: save a running timer, add them to the project, back to Backlog.
        if (full.startedAt) {
          const hours = elapsedHours(full.startedAt, now);
          if (hours > 0) await tx.timeEntry.create({ data: { userId: full.assigneeId, projectId: full.projectId, taskId: full.id, date: todayUtc(now), hours, note: "Timer" } });
        }
        await tx.projectMember.upsert({ where: { projectId_userId: { projectId: full.projectId, userId: choice } }, create: { projectId: full.projectId, userId: choice, role: "MEMBER" }, update: {} });
        await tx.task.update({
          where: { id: t.id },
          data: {
            assigneeId: choice,
            status: "PIPELINE",
            startedAt: null,
            reviewerId: full.reviewerId === choice ? null : full.reviewerId,
            events: { create: { userId: adminId, kind: "STATUS", action: "reassign", fromStatus: full.status, toStatus: "PIPELINE", note: `${req.user.name} is on leave → ${people.get(choice)}` } },
          },
        });
        applied.tasks.push({ ...before, handedTo: choice });
      } else if (full.deadline) {
        const next = addWorkingDays(cal, dateDay(full.deadline), shift);
        await tx.task.update({
          where: { id: t.id },
          data: { deadline: asDate(next), events: { create: { userId: adminId, kind: "STATUS", action: "leave", note: `Due date moved to ${next} (${req.user.name} on leave)` } } },
        });
        applied.tasks.push({ ...before, handedTo: null });
      }
    }
    // Reviews waiting on them (as reviewer, or as the assigner of a task with no reviewer) go to the backup.
    if (req.backupReviewerId && req.backupReviewerId !== req.userId) {
      const reviewing = await tx.task.findMany({
        where: {
          status: { in: NOT_DONE },
          assigneeId: { not: req.backupReviewerId },
          OR: [{ reviewerId: req.userId }, { reviewerId: null, assignedById: req.userId, assigneeId: { not: req.userId } }],
        },
        select: { id: true, reviewerId: true },
      });
      for (const r of reviewing) {
        await tx.task.update({
          where: { id: r.id },
          data: { reviewerId: req.backupReviewerId, events: { create: { userId: adminId, kind: "REVIEWER", note: `Reviewer: ${people.get(req.backupReviewerId) ?? "backup"} while ${req.user.name} is on leave` } } },
        });
        applied.reviewers.push(r);
      }
    }
    await tx.leaveRequest.update({
      where: { id: req.id },
      data: { status: "APPROVED", decidedById: adminId, decidedAt: now, plan: plan as Prisma.InputJsonValue, applied: applied as unknown as Prisma.InputJsonValue, reviewersRestored: false },
    });
  });
}

export async function declineLeave(requestId: string, adminId: string) {
  await db.leaveRequest.updateMany({ where: { id: requestId, status: "PENDING" }, data: { status: "DECLINED", decidedById: adminId, decidedAt: new Date() } });
}

/** Undo an approval or a decline: the request waits again. Undoing an approval puts tasks, due dates and reviewers
 * back (where nobody has changed them since) and removes the custom hours it added. */
export async function undoLeaveDecision(requestId: string, adminId: string) {
  const req = await db.leaveRequest.findUniqueOrThrow({ where: { id: requestId } });
  if (req.status === "PENDING") return;
  const applied = (req.applied ?? { tasks: [], reviewers: [] }) as unknown as Applied;
  await db.$transaction(async (tx) => {
    if (req.status === "APPROVED") {
      if (applied.customHoursId) await tx.customHours.deleteMany({ where: { id: applied.customHoursId } });
      for (const t of applied.tasks ?? []) {
        const now = await tx.task.findUnique({ where: { id: t.id } });
        if (!now) continue;
        if (t.handedTo) {
          if (now.assigneeId !== t.handedTo || !PLANNABLE.includes(now.status)) continue; // moved on since
          await tx.task.update({
            where: { id: t.id },
            data: {
              assigneeId: t.assigneeId,
              status: now.status === "PIPELINE" ? t.status : now.status,
              reviewerId: t.reviewerId,
              startedAt: null,
              events: { create: { userId: adminId, kind: "STATUS", action: "reassign", fromStatus: now.status, toStatus: now.status === "PIPELINE" ? t.status : now.status, note: "Leave approval undone" } },
            },
          });
        } else {
          await tx.task.update({ where: { id: t.id }, data: { deadline: t.deadline ? asDate(t.deadline) : null, events: { create: { userId: adminId, kind: "STATUS", action: "leave", note: "Leave approval undone: due date put back" } } } });
        }
      }
      if (!req.reviewersRestored) await restoreReviewers(tx, applied, req.backupReviewerId);
    }
    await tx.leaveRequest.update({ where: { id: req.id }, data: { status: "PENDING", decidedById: null, decidedAt: null, applied: Prisma.DbNull, reviewersRestored: false } });
  });
}

async function restoreReviewers(tx: Prisma.TransactionClient, applied: Applied, backupId: string | null) {
  // Only where the backup still holds the review and the task is not done.
  for (const r of applied.reviewers ?? []) await tx.task.updateMany({ where: { id: r.id, reviewerId: backupId, status: { in: NOT_DONE } }, data: { reviewerId: r.reviewerId } });
}

/** Once someone's leave is over, the reviews that went to their backup come back to them. Runs lazily when pages that
 * read leave load (no scheduled job). */
export async function restoreReviewersAfterLeave(now = new Date()) {
  const today = todayUtc(now);
  const ended = await db.leaveRequest.findMany({ where: { kind: "TIME_OFF", status: "APPROVED", reviewersRestored: false, toDate: { lt: today } }, select: { id: true, applied: true, backupReviewerId: true } });
  for (const l of ended) {
    await db.$transaction(async (tx) => {
      await restoreReviewers(tx, l.applied as unknown as Applied, l.backupReviewerId);
      await tx.leaveRequest.update({ where: { id: l.id }, data: { reviewersRestored: true } });
    });
  }
}

/** Who is off today (Home's grey line): approved time off covering today, with the part of the day for a half day. */
export async function offToday(now = new Date()) {
  const today = todayUtc(now);
  const rows = await db.leaveRequest.findMany({
    where: { kind: "TIME_OFF", status: "APPROVED", fromDate: { lte: today }, toDate: { gte: today } },
    select: { half: true, fromDate: true, toDate: true, startTime: true, endTime: true, user: { select: { name: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return rows.map((r) => ({ name: r.user.name, part: partOfDay(leaveSpanOf(r)) }));
}

/** "Thu, 19 Nov 2026" (with the year: live test, Dec 2026) */
export const fmtDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** The part of the day a single-day half day covers: "10 AM to 2 PM", "morning" (older requests); "" for whole days. */
export function partOfDay(l: LeaveDates): string {
  if (l.from !== l.to || l.half === "FULL") return "";
  if (l.half === "HALF") return l.off ? `${formatClock(l.off.start)} to ${formatClock(l.off.end)}` : "half day";
  return l.half === "AM" ? "morning" : "afternoon";
}
/** "Thu, 19 Nov to Sat, 21 Nov", "Mon, 30 Nov, 10 AM to 2 PM" or "Mon, 30 Nov, afternoon". */
export function rangeLabel(l: LeaveDates): string {
  if (l.from === l.to) return fmtDay(l.from) + (partOfDay(l) ? `, ${partOfDay(l)}` : "");
  return `${fmtDay(l.from)} to ${fmtDay(l.to)}`;
}
export const daysLabel = (n: number) => (n === 0.5 ? "half a day" : `${n} working day${n === 1 ? "" : "s"}`);
export { addDays };
