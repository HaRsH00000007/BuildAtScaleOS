import "server-only";
import { db } from "./db";
import { formatSpan, stageDurations, totalReviewWaitHours, type StageTime } from "./ops-metrics";
import type { TaskStatus } from "./tasks";

// What the task panel and the task page show beyond the task row (UI handoff, Tasks.html side panel): time in each
// stage, review rounds, delivery KPIs and the activity feed (status changes and comments).

export type ActivityItem = { id: string; at: Date; who: string; kind: "event" | "comment"; text: string; note?: string | null };

const ACTION_TEXT: Record<string, string> = {
  start: "moved it to In Progress",
  deny: "declined it",
  hold: "blocked it",
  resume: "resumed it",
  complete: "submitted it for review",
  approve: "approved it",
  reject: "requested changes",
  revert: "reopened it",
  reassign: "reassigned it",
  client_review: "sent it to client review",
};

export async function loadTaskDetail(task: { id: string; assignedDate: Date; status: TaskStatus; revisionCount: number; completedDate: Date | null }, now: Date) {
  const [events, rounds, comments] = await Promise.all([
    db.taskEvent.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "asc" }, include: { user: { select: { name: true } } } }),
    db.reviewRound.findMany({ where: { taskId: task.id }, orderBy: { round: "asc" }, include: { submittedBy: { select: { name: true } }, decidedBy: { select: { name: true } } } }),
    db.taskComment.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "asc" }, include: { user: { select: { name: true } } } }),
  ]);

  const stages = stageDurations(task, events, now);
  const reviewWait = totalReviewWaitHours(events, now);
  // Turnaround so far: from assignment to approval, or to now while the work is still going.
  const end = task.status === "COMPLETED" ? (events.findLast((e) => e.toStatus === "COMPLETED")?.createdAt ?? task.completedDate ?? now) : now;
  const turnaround = Math.max(0, (end.getTime() - task.assignedDate.getTime()) / 3_600_000);
  const decided = rounds.filter((r) => r.decidedAt);
  const firstPass = decided.length === 0 ? null : task.revisionCount === 0 && decided[0]!.outcome !== "CHANGES";

  const activity: ActivityItem[] = [
    ...events.map((e) => ({
      id: e.id,
      at: e.createdAt,
      who: e.user.name,
      kind: "event" as const,
      text: e.kind === "STATUS" ? (ACTION_TEXT[e.action ?? ""] ?? e.action ?? "changed it") : e.kind === "PRIORITY" ? `changed the priority (${e.note})` : e.kind === "REVIEWER" ? (e.note ?? "changed the reviewer") : `updated the blocker: ${e.note}`,
      note: e.kind === "STATUS" ? e.note : null,
    })),
    ...comments.map((c) => ({ id: c.id, at: c.createdAt, who: c.user.name, kind: "comment" as const, text: c.body })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  return { stages, rounds, activity, kpis: { turnaround, netOfReview: Math.max(0, turnaround - (reviewWait ?? 0)), reviewWait, firstPass } };
}

export type TaskDetail = Awaited<ReturnType<typeof loadTaskDetail>>;

/** "Longest: Revisions, 2.4 days (47%)". */
export function longestStage(stages: StageTime[], label: (s: TaskStatus) => string): string | null {
  const total = stages.reduce((s, x) => s + x.hours, 0);
  const top = [...stages].sort((a, b) => b.hours - a.hours)[0];
  if (!top || total <= 0) return null;
  const span = top.hours >= 24 ? `${(top.hours / 24).toFixed(1)} days` : formatSpan(top.hours);
  return `Longest: ${label(top.status)}, ${span} (${Math.round((top.hours / total) * 100)}%)`;
}
