// Pipeline insights (UI handoff: Insights.html). Pure: the page passes tasks with their status history, the month and
// "now". Backlog, oldest open work and workload describe the pipeline right now; review wait, revisions, on-time and
// time per stage cover the chosen month (tasks due in it; for time per stage, tasks approved in it).
import { dateDay, isVoid, dayIn, isOverdue, sheetSla, stageDurations, taskMonth, totalReviewWaitHours, type SheetTask } from "./ops-metrics";
import { ACTIVE_STATUSES, WORKLOAD_FREE_TASKS } from "./performance";
import type { TaskStatus } from "./tasks";
import { taskSpan, type WorkCalendar } from "./work-clock";

export type InsightEvent = { createdAt: Date; fromStatus: TaskStatus | null; toStatus: TaskStatus | null };
export type InsightTask = SheetTask & {
  id: string;
  code: string;
  title: string;
  status: TaskStatus;
  assigneeId: string;
  assigneeName: string;
  clientName: string;
  revisionCount: number;
  events: InsightEvent[];
  reviewerId?: string | null;
  assignedById?: string;
};

export const BACKLOG_STAGES: TaskStatus[] = ["PIPELINE", "IN_PROGRESS", "PENDING_APPROVAL", "CLIENT_REVIEW", "REJECTED", "ON_HOLD"];
export const REVIEW_WAIT_TARGET_HOURS = 8;
const OPEN = (s: TaskStatus) => s !== "COMPLETED" && !isVoid(s);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** With a work calendar, review wait and stage times are working hours (reviewer's clock under review, the assignee's
 * in progress and revisions), and stage days are working days of the standard length. */
export function insights(tasks: InsightTask[], month: string | "all", now: Date, timeZone: string, people: { id: string; name: string }[], cal?: WorkCalendar) {
  const spanOf = (t: InsightTask) => (cal ? taskSpan(cal, { assigneeId: t.assigneeId, reviewerId: t.reviewerId ?? null, assignedById: t.assignedById ?? t.assigneeId }) : undefined);
  const dayHours = cal ? (cal.standard.end - cal.standard.start) / 60 : 24;
  const live = tasks.filter((t) => !isVoid(t.status));
  const inMonth = live.filter((t) => month === "all" || taskMonth(t, timeZone) === month);
  const today = dayIn(now, timeZone);

  const open = live.filter((t) => OPEN(t.status));
  const inProgress = open.filter((t) => t.status === "IN_PROGRESS").length;

  const waits = inMonth.map((t) => totalReviewWaitHours(t.events, now, spanOf(t))).filter((h): h is number => h != null);
  const avgReviewWait = waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : null;

  const handedIn = inMonth.filter((t) => t.firstSubmittedDate || t.completedDate);
  const rounds = handedIn.reduce((s, t) => s + t.revisionCount, 0);
  const revisionsPerTask = handedIn.length ? rounds / handedIn.length : null;

  let on = 0;
  let late = 0;
  for (const t of inMonth) {
    const s = sheetSla(t, now, timeZone);
    if (s === "ON_TIME") on++;
    if (s === "LATE") late++;
  }
  const onTime = on + late ? (on / (on + late)) * 100 : null;

  const backlog = BACKLOG_STAGES.map((status) => ({ status, count: open.filter((t) => t.status === status).length }));

  // Average days in each stage, over tasks approved in the month that passed through it.
  const closed = live.filter((t) => t.status === "COMPLETED" && t.completedDate && (month === "all" || dayIn(t.completedDate, timeZone).slice(0, 7) === month));
  const sums = new Map<TaskStatus, { hours: number; n: number }>();
  for (const t of closed)
    for (const s of stageDurations(t, t.events, now, spanOf(t))) {
      const cur = sums.get(s.status) ?? { hours: 0, n: 0 };
      sums.set(s.status, { hours: cur.hours + s.hours, n: cur.n + 1 });
    }
  const stageDays = BACKLOG_STAGES.filter((s) => sums.has(s)).map((s) => ({ status: s, days: sums.get(s)!.hours / sums.get(s)!.n / dayHours, hours: sums.get(s)!.hours / sums.get(s)!.n }));
  const slowest = stageDays.reduce<(typeof stageDays)[number] | null>((m, s) => (!m || s.days > m.days ? s : m), null);

  const oldest = [...open]
    .sort((a, b) => a.assignedDate.getTime() - b.assignedDate.getTime())
    .slice(0, 5)
    .map((t) => ({
      task: t,
      daysOpen: Math.max(0, daysBetween(dayIn(t.assignedDate, timeZone), today)),
      overdue: isOverdue(t, now, timeZone),
    }));

  const load = people
    .map((p) => ({ ...p, active: open.filter((t) => t.assigneeId === p.id && ACTIVE_STATUSES.includes(t.status)).length }))
    .filter((p) => p.active > 0)
    .sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));

  return {
    openCount: open.length,
    inProgress,
    avgReviewWait,
    rounds,
    handedIn: handedIn.length,
    revisionsPerTask,
    onTime,
    backlog,
    stageDays,
    slowest,
    closedCount: closed.length,
    oldest,
    load,
    healthyLoad: WORKLOAD_FREE_TASKS,
  };
}
