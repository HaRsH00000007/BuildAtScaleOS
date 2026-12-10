import "server-only";
import { db } from "./db";
import { DEADLINE_TEXT } from "./deadline-agreement";
import { firstSubmissionAt, stageDurations, totalReviewWaitHours, turnaroundHours, type SheetTask, type StageTime } from "./ops-metrics";
import { TIME_ZONE } from "./org";
import type { TaskStatus } from "./tasks";
import { loadWorkCalendar } from "./work-calendar";
import { formatWorkHours, heldHours, reviewerOf, taskSpan, workingHours } from "./work-clock";

// What the task panel and the task page show beyond the task row (UI handoff, Tasks.html side panel): time in each
// stage, review rounds, delivery KPIs and the activity feed (status changes and comments).

export type ActivityItem = { id: string; at: Date; who: string; kind: "event" | "comment"; text: string; note?: string | null };

const ACTION_TEXT: Record<string, string> = {
  start: "moved it to In Progress",
  deny: "declined it",
  hold: "blocked it",
  resume: "resumed it",
  unblock: "unblocked it",
  still_on: "said they're still working on it",
  complete: "submitted it for review",
  approve: "approved it",
  reject: "requested changes",
  revert: "reopened it",
  reassign: "reassigned it",
  client_review: "sent it to client review",
  done: "marked it as done",
  leave: "updated it for a leave",
  cancel: "cancelled it",
  restore: "restored it",
};

type DetailTask = SheetTask & { id: string; revisionCount: number; assigneeId: string; reviewerId: string | null; assignedById: string };

/** Everything here is in working hours (work-clock.ts): each stage on the clock of whoever held the task then. */
export async function loadTaskDetail(task: DetailTask, now: Date) {
  const [events, roundRows, comments, cal] = await Promise.all([
    db.taskEvent.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "asc" }, include: { user: { select: { name: true } } } }),
    db.reviewRound.findMany({ where: { taskId: task.id }, orderBy: { round: "asc" }, include: { submittedBy: { select: { name: true } }, decidedBy: { select: { name: true } } } }),
    db.taskComment.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "asc" }, include: { user: { select: { name: true } } } }),
    loadWorkCalendar(),
  ]);

  const span = taskSpan(cal, task);
  const stages = stageDurations(task, events, now, span);
  const held = heldHours(stages);
  const reviewWait = totalReviewWaitHours(events, now, span);
  const reviewer = reviewerOf(task);
  // Each round's wait, on the clock of whoever answered it (or the current reviewer while it waits).
  const rounds = roundRows.map((r) => ({ ...r, waitHours: workingHours(cal, r.decidedById ?? reviewer, r.submittedAt, r.decidedAt ?? now) }));
  // The sheet's Net Turnaround (assigned → 1st submission) and Completion Time (start → completion), in the assignee's
  // working hours.
  const firstSub = firstSubmissionAt(task, TIME_ZONE);
  const netTurnaround = firstSub ? workingHours(cal, task.assigneeId, task.assignedDate, firstSub) : null;
  const completion = turnaroundHours(task) == null ? null : workingHours(cal, task.assigneeId, task.startDate ?? task.assignedDate, task.completedDate!);
  const decided = rounds.filter((r) => r.decidedAt);
  const firstPass = decided.length === 0 ? null : task.revisionCount === 0 && decided[0]!.outcome !== "CHANGES" && decided[0]!.outcome !== "INCOMPLETE";

  const activity: ActivityItem[] = [
    ...events.map((e) => ({
      id: e.id,
      at: e.createdAt,
      who: e.user.name,
      kind: "event" as const,
      text:
        e.kind === "STATUS"
          ? (ACTION_TEXT[e.action ?? ""] ?? e.action ?? "changed it")
          : e.kind === "BRIEF"
            ? "updated the brief"
            : e.kind === "DEADLINE"
            ? (DEADLINE_TEXT[e.action ?? ""] ?? "changed the deadline")
            : e.kind === "PRIORITY"
              ? `changed the priority (${e.note})`
              : e.kind === "REVIEWER"
                ? (e.note ?? "changed the reviewer")
                : `updated the blocker: ${e.note}`,
      note: e.kind === "STATUS" ? (e.note ? `“${e.note}”` : null) : e.kind === "DEADLINE" ? e.note : e.kind === "BRIEF" ? `Before: ${e.note || "no brief"}` : null,
    })),
    ...comments.map((c) => ({ id: c.id, at: c.createdAt, who: c.user.name, kind: "comment" as const, text: c.body })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  return { stages, rounds, activity, kpis: { assigneeHours: held.assignee, reviewerHours: held.reviewer, reviewWait, netTurnaround, completion, firstPass } };
}

export type TaskDetail = Awaited<ReturnType<typeof loadTaskDetail>>;

/** "Longest: Revisions, 12.5 working h (47%)". */
export function longestStage(stages: StageTime[], label: (s: TaskStatus) => string): string | null {
  const total = stages.reduce((s, x) => s + x.hours, 0);
  const top = [...stages].sort((a, b) => b.hours - a.hours)[0];
  if (!top || total <= 0) return null;
  return `Longest: ${label(top.status)}, ${formatWorkHours(top.hours)} (${Math.round((top.hours / total) * 100)}%)`;
}
