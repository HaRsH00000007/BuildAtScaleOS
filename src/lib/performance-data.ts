import "server-only";
import type { Prisma } from "@prisma/client";
import { cache } from "react";
import { db } from "./db";
import { dayIn, stageDurations, taskMonth } from "./ops-metrics";
import { TIME_ZONE } from "./org";
import { ACTIVE_STATUSES, monthScore, monthsBetween, type MonthScore, type ReviewItem, type ScorePart, type ScoreTask } from "./performance";
import { loadWorkCalendar } from "./work-calendar";
import { heldHours, REVIEW_RESPONSE_HOURS, reviewerOf, taskSpan, workingHours } from "./work-clock";

// Loads the tasks the appraisal score reads, and locks finished months into PerformanceSnapshot rows (the handoff:
// "Live until 30 Nov. Locks on 1 Dec ... and is saved as a snapshot"). Locking happens lazily, the first time anyone
// opens Home or My performance after a month ends, so no scheduled job is needed.

export const SCORE_TASK_SELECT = {
  assigneeId: true,
  status: true,
  deadline: true,
  deadlineTime: true,
  completedDate: true,
  assignedDate: true,
  startDate: true,
  underReviewAt: true,
  firstSubmittedDate: true,
  firstSubmittedTime: true,
  revisionCount: true,
} satisfies Prisma.TaskSelect;

/** The org's calendar month right now (YYYY-MM). */
export const liveMonth = (now: Date) => dayIn(now, TIME_ZONE).slice(0, 7);

/** Score tasks, with the working hours the assignee held each approved one (the speed part). */
export async function loadScoreTasks(where: Prisma.TaskWhereInput = {}): Promise<(ScoreTask & { id: string })[]> {
  const [rows, cal] = await Promise.all([
    db.task.findMany({
      where,
      select: {
        ...SCORE_TASK_SELECT,
        id: true,
        reviewerId: true,
        assignedById: true,
        events: { where: { toStatus: { not: null } }, select: { createdAt: true, fromStatus: true, toStatus: true } },
      },
    }),
    loadWorkCalendar(),
  ]);
  const now = new Date();
  return rows.map(({ events, reviewerId, assignedById, ...t }) => ({
    ...t,
    assigneeHours: t.status === "COMPLETED" ? heldHours(stageDurations(t, events, now, taskSpan(cal, { assigneeId: t.assigneeId, reviewerId, assignedById }))).assignee : null,
  }));
}

/** Reviews each person was asked for (review responsiveness): every round sent to them, by the month it was sent,
 * answered within 8 working hours on their clock or not. */
export const loadReviewItems = cache(async (now: Date): Promise<Map<string, ReviewItem[]>> => {
  const [rounds, cal] = await Promise.all([
    db.reviewRound.findMany({ select: { submittedAt: true, decidedAt: true, decidedById: true, task: { select: { reviewerId: true, assignedById: true, assigneeId: true } } } }),
    loadWorkCalendar(),
  ]);
  const map = new Map<string, ReviewItem[]>();
  for (const r of rounds) {
    const who = r.decidedById ?? reviewerOf(r.task);
    if (who === r.task.assigneeId) continue; // nobody reviews their own work
    const hours = workingHours(cal, who, r.submittedAt, r.decidedAt ?? now);
    if (!r.decidedAt && hours <= REVIEW_RESPONSE_HOURS) continue; // still within time
    map.set(who, [...(map.get(who) ?? []), { month: dayIn(r.submittedAt, TIME_ZONE).slice(0, 7), inTime: !!r.decidedAt && hours <= REVIEW_RESPONSE_HOURS }]);
  }
  return map;
});

/** Active tasks on each person's desk today (the workload part of the live month). */
export function activeByPerson(tasks: ScoreTask[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const t of tasks) if (ACTIVE_STATUSES.includes(t.status)) map.set(t.assigneeId, (map.get(t.assigneeId) ?? 0) + 1);
  return map;
}

export type SnapshotRow = MonthScore & { id: string | null; state: "live" | "locked"; lockedAt: Date | null; amendReason: string | null; amendedBy: string | null };

/** Saves a snapshot for every finished month with work due that has none yet. Never rewrites an existing snapshot. */
export async function lockFinishedMonths(userIds: string[], tasks: ScoreTask[], now: Date): Promise<void> {
  const live = liveMonth(now);
  if (!userIds.length) return;
  const [existing, reviews] = await Promise.all([db.performanceSnapshot.findMany({ where: { userId: { in: userIds } }, select: { userId: true, month: true } }), loadReviewItems(now)]);
  const have = new Set(existing.map((s) => `${s.userId}|${s.month}`));
  const rows: Prisma.PerformanceSnapshotCreateManyInput[] = [];
  for (const userId of userIds) {
    const mine = tasks.filter((t) => t.assigneeId === userId);
    const months = new Set(mine.map((t) => taskMonth(t, TIME_ZONE)).filter((m) => m < live));
    for (const month of months) {
      if (have.has(`${userId}|${month}`)) continue;
      const s = monthScore(mine, month, now, TIME_ZONE, undefined, reviews.get(userId));
      if (!s) continue;
      rows.push({
        userId,
        month,
        score: s.score,
        tier: s.tier,
        counted: s.counted,
        done: s.done,
        late: s.late,
        onTimeRate: s.onTimeRate,
        firstPassRate: s.firstPassRate,
        avgHours: s.avgHours,
        parts: s.parts as unknown as Prisma.InputJsonValue,
      });
    }
  }
  if (rows.length) await db.performanceSnapshot.createMany({ data: rows, skipDuplicates: true });
}

/** One person's history, oldest first: locked snapshots plus the live month. */
export async function scoreHistory(userId: string, tasks: ScoreTask[], now: Date, activeNow: number): Promise<SnapshotRow[]> {
  const live = liveMonth(now);
  const snaps = await db.performanceSnapshot.findMany({ where: { userId }, orderBy: { month: "asc" }, include: { amendedBy: { select: { name: true } } } });
  const rows: SnapshotRow[] = snaps
    .filter((s) => s.month < live)
    .map((s) => ({
      id: s.id,
      month: s.month,
      score: s.score,
      tier: s.tier,
      parts: s.parts as unknown as ScorePart[],
      counted: s.counted,
      done: s.done,
      late: s.late,
      onTimeRate: s.onTimeRate,
      firstPassRate: s.firstPassRate,
      avgHours: s.avgHours,
      active: 0,
      state: "locked",
      lockedAt: s.lockedAt,
      amendReason: s.amendReason,
      amendedBy: s.amendedBy?.name ?? null,
    }));
  const current = monthScore(tasks, live, now, TIME_ZONE, activeNow, (await loadReviewItems(now)).get(userId));
  if (current) rows.push({ ...current, id: null, state: "live", lockedAt: null, amendReason: null, amendedBy: null });
  return rows;
}

/** Leaderboard for a month: live scores for the current month, locked snapshots for past ones. */
export async function monthBoard(people: { id: string; name: string }[], tasks: ScoreTask[], month: string, now: Date) {
  const live = liveMonth(now);
  if (month >= live) {
    const active = activeByPerson(tasks);
    const reviews = await loadReviewItems(now);
    return people
      .map((p) => {
        const s = monthScore(
          tasks.filter((t) => t.assigneeId === p.id),
          month,
          now,
          TIME_ZONE,
          active.get(p.id) ?? 0,
          reviews.get(p.id),
        );
        return s ? { userId: p.id, name: p.name, score: s.score, tier: s.tier } : null;
      })
      .filter((r): r is NonNullable<typeof r> => !!r)
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }
  const names = new Map(people.map((p) => [p.id, p.name]));
  const snaps = await db.performanceSnapshot.findMany({ where: { month, userId: { in: people.map((p) => p.id) } } });
  return snaps
    .map((s) => ({ userId: s.userId, name: names.get(s.userId) ?? "", score: s.score, tier: s.tier }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

/** Months a person can pick on My performance: from their first month with work to now, newest first. */
export function pickableMonths(tasks: ScoreTask[], now: Date): string[] {
  const live = liveMonth(now);
  const months = tasks.map((t) => taskMonth(t, TIME_ZONE)).filter((m) => m <= live);
  const first = months.length ? months.reduce((a, b) => (a < b ? a : b)) : live;
  return monthsBetween(first, live).reverse();
}
