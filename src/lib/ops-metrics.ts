// Ops Tracker rules (plan v2, page 6). The Ops Tracker is our own module, not part of the demo, so every rule here is
// an assumption (A) taken from the plan and the Google Sheets it replaces. Pure: callers pass "now" and the time zone.
import type { TaskStatus } from "./tasks";

export type Priority = "LOW" | "NORMAL" | "HIGH" | "URGENT";

// The UI handoff's status names (buildatscale-os-ui.zip), in pipeline order. The enum names stay as they were.
export const PIPELINE_STATUS_LABEL: Record<TaskStatus, string> = {
  PIPELINE: "Backlog",
  IN_PROGRESS: "In Progress",
  PENDING_APPROVAL: "Under Review",
  CLIENT_REVIEW: "Client Review",
  REJECTED: "Revisions",
  ON_HOLD: "On hold",
  COMPLETED: "Done",
  DECLINED: "Declined",
  CANCELLED: "Cancelled",
};
export const PIPELINE_STATUSES = Object.keys(PIPELINE_STATUS_LABEL) as TaskStatus[];

/** Declined or cancelled: counted nowhere (not open, not done, not late). */
export const isVoid = (s: TaskStatus | null | undefined) => s === "DECLINED" || s === "CANCELLED";
export const VOID_STATUSES: TaskStatus[] = ["DECLINED", "CANCELLED"];

/** A project still running after its due date (live test, Dec 2026: November projects still showed as Active). */
export const isPastDue = (p: { status: string; endDate: Date | null }, today: string) => (p.status === "ACTIVE" || p.status === "ON_HOLD") && !!p.endDate && dateDay(p.endDate) < today;

/** Waiting on a reviewer or the client. */
export const isInReview = (s: TaskStatus | null | undefined) => s === "PENDING_APPROVAL" || s === "CLIENT_REVIEW";

export const PRIORITY_LABEL: Record<Priority, string> = { URGENT: "Critical", HIGH: "High", NORMAL: "Medium", LOW: "Low" };
export const PRIORITIES: Priority[] = ["URGENT", "HIGH", "NORMAL", "LOW"];
export const PRIORITY_RANK: Record<Priority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

// Blocker reasons are a shared list in the BlockerType table (A): the four plan v2 reasons plus any a user adds.
// Picking this value in the blocker form means "add the name typed in newBlocker".
export const NEW_BLOCKER = "__new";
export const BLOCKER_NAME_MAX = 60;

/** Tidies a typed blocker name: trims and collapses inner whitespace. Names are unique ignoring case (A). */
export function normaliseBlockerName(raw: string) {
  return raw.trim().replace(/\s+/g, " ");
}

export type MetricTask = {
  status: TaskStatus;
  deadline: Date | null; // stored as a calendar date (UTC midnight)
  completedDate: Date | null; // when the assignee finished (set on Complete)
  assignedDate: Date;
  startDate?: Date | null;
  underReviewAt?: Date | null;
};

/** Calendar day of an instant in the org's time zone, as YYYY-MM-DD. */
export const dayIn = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
/** Calendar day of a date-only value (stored at UTC midnight). */
export const dateDay = (d: Date) => d.toISOString().slice(0, 10);
/** An instant shown as its calendar day in the org's time zone, dd-mm-yyyy (dates like deadlines use formatDate). */
export function formatDayIn(d: Date | null | undefined, timeZone: string): string {
  if (!d) return "—";
  return new Date(`${dayIn(d, timeZone)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
/** Half-hour slots "00:00"…"23:30" for the sheet's time columns (deadline time, 1st submission time). */
export const TIME_SLOTS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
/** "18:00" → "6:00 PM"; empty → "—". */
export function formatTimeSlot(hhmm: string | null | undefined): string {
  if (!hhmm) return "—";
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
const daysBetween =(from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Work is handed in once the assignee completes it (Under review or Completed). */
export const isFinished = (t: Pick<MetricTask, "status" | "completedDate">) => (t.status === "COMPLETED" || isInReview(t.status)) && !!t.completedDate;
/** Still with the assignee: counts toward overdue and urgency. */
export const isOpen = (s: TaskStatus) => s === "PIPELINE" || s === "IN_PROGRESS" || s === "ON_HOLD" || s === "REJECTED";

export type Sla = "ON_TIME" | "LATE" | "OVERDUE" | "OPEN" | "NO_DUE_DATE" | "NOT_COUNTED";
// The sheet's SLA Delivery Status values (On Time, Late Completion, Overdue, No Deadline); "Open" = not yet due.
export const SLA_LABEL: Record<Sla, string> = { ON_TIME: "On time", LATE: "Late completion", OVERDUE: "Overdue", OPEN: "Open", NO_DUE_DATE: "No deadline", NOT_COUNTED: "—" };

// ── One on-time rule and one overdue rule (live test, Dec 2026) ──────────────────────────────────────────────────
// Every page uses these, so on-time and overdue read the same everywhere. A deadline is its date plus its time; a
// deadline with no time is due at the end of that day.

/** The deadline as an instant. */
export const dueAt = (t: { deadline: Date | null; deadlineTime?: string | null }, timeZone: string) => sheetInstant(t.deadline, t.deadlineTime, timeZone);

/** Overdue: still with the assignee and past the deadline date and time. */
export function isOverdue(t: { status: TaskStatus; deadline: Date | null; deadlineTime?: string | null }, now: Date, timeZone: string): boolean {
  if (!isOpen(t.status)) return false;
  const due = dueAt(t, timeZone);
  return !!due && now > due;
}

/** The SLA for any task: the sheet rule (sheetSla), 1st submission against the deadline date and time. */
export const slaStatus = (t: SheetTask, now: Date, timeZone: string): Sla => sheetSla(t, now, timeZone);

/** On time and late among tasks handed in, and the on-time rate (null when nothing with a deadline was handed in). */
export function onTimeCounts(tasks: SheetTask[], now: Date, timeZone: string): { onTime: number; late: number; rate: number | null } {
  let onTime = 0;
  let late = 0;
  for (const t of tasks) {
    const s = sheetSla(t, now, timeZone);
    if (s === "ON_TIME") onTime++;
    if (s === "LATE") late++;
  }
  return { onTime, late, rate: onTime + late ? (onTime / (onTime + late)) * 100 : null };
}

/** Whole calendar days from the deadline's day to an instant's day, at least 1 once past the deadline. */
function daysPast(t: SheetTask, at: Date, timeZone: string): number {
  return Math.max(1, daysBetween(dayIn(dueAt(t, timeZone)!, timeZone), dayIn(at, timeZone)));
}

export type Urgency = { label: string; tone: "red" | "amber" | "green" | "slate"; daysOverdue: number };

/** Urgency for open tasks only: Overdue (Xd), Due today, or On track (A, sheet's Urgency column). Past the deadline's
 * time on its own day counts as overdue. */
export function urgency(t: SheetTask, now: Date, timeZone: string): Urgency | null {
  if (!isOpen(t.status)) return null;
  if (!t.deadline) return { label: "No due date", tone: "slate", daysOverdue: 0 };
  if (isOverdue(t, now, timeZone)) {
    const late = daysBetween(dateDay(t.deadline), dayIn(now, timeZone));
    return { label: late > 0 ? `Overdue (${late}d)` : "Overdue (today)", tone: "red", daysOverdue: late };
  }
  if (dateDay(t.deadline) === dayIn(now, timeZone)) return { label: "Due today", tone: "amber", daysOverdue: 0 };
  return { label: "On track", tone: "green", daysOverdue: 0 };
}

/** The sheet's Urgency column: urgency while open, otherwise where the work ended up (A: the sheet shows "Completed"). */
export function urgencyColumn(t: SheetTask, now: Date, timeZone: string): Urgency {
  const open = urgency(t, now, timeZone);
  if (open) return open;
  if (t.status === "COMPLETED") return { label: "Completed", tone: "green", daysOverdue: 0 };
  if (isInReview(t.status)) return { label: PIPELINE_STATUS_LABEL[t.status], tone: "slate", daysOverdue: 0 };
  return { label: "Declined", tone: "slate", daysOverdue: 0 };
}

/**
 * The sheet's Month column: the month a task is due, so late work stays in the month it was promised for (seen in the
 * sheet: due 15 Jun, finished in Sep, listed under June). Tasks without a due date use the month they were assigned (A).
 */
export function taskMonth(t: Pick<MetricTask, "deadline" | "assignedDate">, timeZone: string): string {
  return (t.deadline ? dateDay(t.deadline) : dayIn(t.assignedDate, timeZone)).slice(0, 7);
}

/** A duration in hours as the sheet shows it: hours:minutes, e.g. 39:00 or 0:05. */
export function formatDuration(hours: number | null | undefined): string {
  if (hours == null) return "—";
  const minutes = Math.round(hours * 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

const hoursBetween = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 3_600_000);

/** Turnaround: from start (first In Progress, else assignment) to completion, in hours (A). */
export function turnaroundHours(t: MetricTask): number | null {
  if (!isFinished(t)) return null;
  return hoursBetween(t.startDate ?? t.assignedDate, t.completedDate!);
}

/** Review wait: from entering review to the decision, or to now while still waiting (A). */
export function reviewWaitHours(underReviewAt: Date | null | undefined, decidedAt: Date | null | undefined, now: Date): number | null {
  if (!underReviewAt) return null;
  return hoursBetween(underReviewAt, decidedAt ?? now);
}

/**
 * Review wait for the latest review round. `lastDecisionAt` is the latest approve/return; one from before the task last
 * entered review belongs to an earlier round. Null when the task never reached review or is back with the assignee.
 */
export function reviewWait(t: { status: TaskStatus; underReviewAt?: Date | null }, lastDecisionAt: Date | null | undefined, now: Date): number | null {
  if (!t.underReviewAt) return null;
  const decided = lastDecisionAt && lastDecisionAt >= t.underReviewAt ? lastDecisionAt : undefined;
  if (!isInReview(t.status) && !decided) return null;
  return reviewWaitHours(t.underReviewAt, isInReview(t.status) ? undefined : decided, now);
}

// ── The Creatives Task Tracker's red KPI columns (formula-driven, never typed in) ──────────────────────────────────
// The sheet keeps dates and times in separate columns. A date with no time counts as the end of that day (A).

/** Minutes the time zone is ahead of UTC at instant d. */
function zoneOffsetMinutes(d: Date, timeZone: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(d.getTime() / 60000) * 60000) / 60000;
}

/** A sheet date (calendar date, stored at UTC midnight) plus an optional "HH:MM" in the org's time zone, as an instant. */
export function sheetInstant(date: Date | null | undefined, time: string | null | undefined, timeZone: string): Date | null {
  if (!date) return null;
  const [h, m] = time ? time.split(":").map(Number) : [24, 0];
  const wall = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), h, m);
  return new Date(wall - zoneOffsetMinutes(new Date(wall), timeZone) * 60000);
}

export type SheetTask = MetricTask & {
  deadlineTime?: string | null;
  firstSubmittedDate?: Date | null;
  firstSubmittedTime?: string | null;
};

/** 1st Submission Date & Time; tasks finished before the column existed fall back to their completion time (A). */
export function firstSubmissionAt(t: SheetTask, timeZone: string): Date | null {
  return sheetInstant(t.firstSubmittedDate, t.firstSubmittedTime, timeZone) ?? (isFinished(t) ? t.completedDate : null);
}

/** Net Turnaround (Hrs) = 1st Submission Date & Time − Assigned Date & Time. */
export function netTurnaroundHours(t: SheetTask, timeZone: string): number | null {
  const sub = firstSubmissionAt(t, timeZone);
  return sub ? hoursBetween(t.assignedDate, sub) : null;
}

/** How long a stretch in a status counts: wall-clock hours by default, or working hours on the right person's clock
 * (work-clock.ts taskSpan). */
export type Span = (status: TaskStatus, a: Date, b: Date) => number;
const wallSpan: Span = (_s, a, b) => hoursBetween(a, b);

/**
 * Review Wait Time (Hrs): every stretch the task spent Under Review or Client Review, added up (the open one runs to
 * now). With a working-hours span, client time counts for nobody, so only the reviewer's hours add up.
 */
export function totalReviewWaitHours(events: { createdAt: Date; fromStatus: TaskStatus | null; toStatus: TaskStatus | null }[], now: Date, span: Span = wallSpan): number | null {
  let total = 0;
  let stage: TaskStatus | null = null;
  let since: Date | null = null;
  let reviewed = false;
  for (const e of [...events].filter((x) => x.toStatus).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    if (since && stage) total += span(stage, since, e.createdAt);
    stage = isInReview(e.toStatus) ? e.toStatus : null;
    since = stage ? e.createdAt : null;
    if (stage) reviewed = true;
  }
  if (since && stage) total += span(stage, since, now);
  return reviewed ? total : null;
}

/**
 * The sheet's SLA Delivery Status: On Time if the 1st submission came by the deadline (date & time), Late Completion
 * if after it, Overdue if the deadline passed with no submission yet. Open = not yet due.
 */
export function sheetSla(t: SheetTask, now: Date, timeZone: string): Sla {
  if (isVoid(t.status)) return "NOT_COUNTED";
  const due = sheetInstant(t.deadline, t.deadlineTime, timeZone);
  if (!due) return "NO_DUE_DATE";
  const sub = firstSubmissionAt(t, timeZone);
  if (sub) return sub <= due ? "ON_TIME" : "LATE";
  return now > due ? "OVERDUE" : "OPEN";
}

/** 33 → "33.0h". */
export const formatHoursDecimal = (h: number | null | undefined) => (h == null ? "—" : `${h.toFixed(1)}h`);

export type PipelineSummary = {
  total: number;
  byStatus: Record<TaskStatus, number>;
  overdueOpen: number;
  onTime: number;
  late: number;
  onTimeRate: number | null; // finished on time / finished with a due date
  blocked: number;
};

export function pipelineSummary(tasks: SheetTask[], now: Date, timeZone: string): PipelineSummary {
  const byStatus = Object.fromEntries(PIPELINE_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
  for (const t of tasks) byStatus[t.status]++;
  const { onTime, late, rate } = onTimeCounts(tasks, now, timeZone);
  const overdueOpen = tasks.filter((t) => isOverdue(t, now, timeZone)).length;
  return { total: tasks.length, byStatus, overdueOpen, onTime, late, onTimeRate: rate, blocked: byStatus.ON_HOLD };
}

/** Completed tasks / all tasks except declined ones (A, sheet's Completion Rate). */
export function completionPct(tasks: Pick<MetricTask, "status">[]): number | null {
  const counted = tasks.filter((t) => !isVoid(t.status));
  return counted.length ? (counted.filter((t) => t.status === "COMPLETED").length / counted.length) * 100 : null;
}

export type WorkflowState = { status: TaskStatus; startDate: Date | null; assignedDate?: Date; completedDate?: Date | null; firstSubmittedDate?: Date | null };

/** An instant as the sheet's date + half-hour time slot in the org's time zone (time rounded down to the slot). */
export function slotIn(d: Date, timeZone: string): { date: Date; time: string } {
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  const [h, m] = hm.split(":");
  return { date: new Date(`${dayIn(d, timeZone)}T00:00:00Z`), time: `${h}:${Number(m) < 30 ? "00" : "30"}` };
}

/**
 * Extra Ops Tracker fields a workflow action updates, on top of the status change My Tasks already makes (A).
 * Start/resume stamp the first start; entering review stamps underReviewAt; approve counts a review; reject counts a
 * revision; revert (reopen) counts a reopen. Leaving On Hold keeps the blocker category and note, as the sheet does, so
 * finished tasks still show what held them up; only the client's to-do is cleared. The first Complete stamps the
 * sheet's 1st Submission Date/Time (in timeZone) unless one is already set.
 */
export function workflowEffects(action: string, before: WorkflowState, after: TaskStatus, now: Date, timeZone?: string) {
  const data: {
    startDate?: Date;
    firstSubmittedDate?: Date;
    firstSubmittedTime?: string;
    underReviewAt?: Date | null;
    reviewCount?: { increment: number };
    revisionCount?: { increment: number };
    reopenCount?: { increment: number };
    clientAction?: null;
  } = {};
  if (after === "IN_PROGRESS" && !before.startDate) data.startDate = now;
  // Submitting counts as starting (live test, Dec 2026): work handed in straight from Backlog was done since it was
  // assigned, so Started is the assignment and that stretch counts on the assignee's clock (stageDurations).
  if (action === "complete" && !before.startDate) data.startDate = before.assignedDate ?? now;
  if (after === "PENDING_APPROVAL") data.underReviewAt = now;
  if ((action === "complete" || action === "done") && timeZone && !before.firstSubmittedDate) {
    const slot = slotIn(now, timeZone);
    data.firstSubmittedDate = slot.date;
    data.firstSubmittedTime = slot.time;
  }
  if (action === "approve") data.reviewCount = { increment: 1 };
  if (action === "reject") data.revisionCount = { increment: 1 };
  if (action === "revert") data.reopenCount = { increment: 1 };
  if (before.status === "ON_HOLD" && after !== "ON_HOLD") data.clientAction = null;
  return data;
}

// ── UI handoff (buildatscale-os-ui.zip): plain-language due text and time in each stage ─────────────────────────────

export type DueTone = "red" | "amber" | "ink" | "grey" | "green";
export type DueText = { label: string; tone: DueTone };

/**
 * The handoff's due column: Overdue (2d), Due today, Due in 1d for the next two days, Approaching (5d) within five,
 * On track (9d) after that; Blocked · reason while on hold; Done on time / Done 1d late once approved.
 * Done, overdue and on-time all use the deadline date and time (dueAt, isOverdue, sheetSla).
 */
export function dueText(t: SheetTask & { blockerName?: string | null }, now: Date, timeZone: string): DueText {
  if (t.status === "DECLINED") return { label: "Declined", tone: "grey" };
  if (t.status === "CANCELLED") return { label: "Cancelled", tone: "grey" };
  if (t.status === "ON_HOLD") return { label: t.blockerName ? `Blocked · ${t.blockerName.toLowerCase()}` : "Blocked", tone: "red" };
  if (t.status === "COMPLETED") {
    // The same rule as on-time everywhere (sheetSla): 1st submission against the deadline date and time.
    const sla = sheetSla(t, now, timeZone);
    if (sla === "ON_TIME") return { label: "Done on time", tone: "green" };
    if (sla === "LATE") return { label: `Done ${daysPast(t, firstSubmissionAt(t, timeZone)!, timeZone)}d late`, tone: "green" };
    return { label: "Done", tone: "green" };
  }
  if (!t.deadline) return { label: "No due date", tone: "grey" };
  const left = daysBetween(dayIn(now, timeZone), dateDay(t.deadline));
  if (left < 0) return { label: `Overdue (${-left}d)`, tone: "red" };
  if (isOverdue(t, now, timeZone)) return { label: "Overdue (today)", tone: "red" };
  if (left === 0) return { label: "Due today", tone: "amber" };
  // "Due in 2d", not "Critical": that clashed with the Critical priority (live test, Dec 2026).
  if (left <= 2) return { label: `Due in ${left}d`, tone: "amber" };
  if (left <= 5) return { label: `Approaching (${left}d)`, tone: "ink" };
  return { label: `On track (${left}d)`, tone: "grey" };
}

export type StageTime = { status: TaskStatus; hours: number };

/**
 * Time in each stage, from the status history: the task sits in Backlog from assignment until its first move, then in
 * each status until the next move; the current stage runs to now. Stages are listed in pipeline order, each once.
 */
export function stageDurations(
  t: { assignedDate: Date; status: TaskStatus },
  events: { createdAt: Date; fromStatus: TaskStatus | null; toStatus: TaskStatus | null }[],
  now: Date,
  span: Span = wallSpan,
): StageTime[] {
  const moves = events.filter((e) => e.toStatus).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const totals = new Map<TaskStatus, number>();
  let stage: TaskStatus = moves[0]?.fromStatus ?? t.status;
  let since = t.assignedDate;
  for (const e of moves) {
    // Handed in straight from Backlog: that stretch was the work, so it counts as In Progress (submitting = starting).
    const held = stage === "PIPELINE" && (isInReview(e.toStatus) || e.toStatus === "COMPLETED") ? "IN_PROGRESS" : stage;
    totals.set(held, (totals.get(held) ?? 0) + span(held, since, e.createdAt));
    stage = e.toStatus!;
    since = e.createdAt;
  }
  if (t.status !== "COMPLETED" && !isVoid(t.status)) totals.set(stage, (totals.get(stage) ?? 0) + span(stage, since, now));
  return PIPELINE_STATUSES.filter((s) => totals.has(s)).map((s) => ({ status: s, hours: totals.get(s)! }));
}

/** 2.4 days → "2.4d"; under a day → hours, "5.5h". */
export const formatSpan = (hours: number) => (hours >= 24 ? `${(hours / 24).toFixed(1)}d` : `${hours.toFixed(1)}h`);
