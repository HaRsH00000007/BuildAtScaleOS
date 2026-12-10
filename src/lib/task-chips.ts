// The Tasks screen's filter chips and Just me / Everyone scope (buildatscale-os-ui.zip, Tasks.html). Pure, so the
// chip counts and the list always agree: the page loads the month's tasks once and filters them here.
import { dateDay, isVoid, dayIn, isInReview, isOverdue } from "./ops-metrics";
import type { TaskStatus } from "./tasks";

export const CHIPS = [
  { key: "open", label: "Open" },
  { key: "week", label: "Due this week" },
  { key: "overdue", label: "Overdue" },
  { key: "waiting", label: "Waiting on me" },
  { key: "blocked", label: "Blocked" },
  { key: "done", label: "Done" },
] as const;
export type Chip = (typeof CHIPS)[number]["key"];
export const isChip = (v: string | undefined): v is Chip => CHIPS.some((c) => c.key === v);

export type Scope = "mine" | "all";

export type ChipTask = { status: TaskStatus; deadline: Date | null; deadlineTime?: string | null; assigneeId: string; reviewerId: string | null; assignedById: string };

/** YYYY-MM-DD plus n days. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Does the task belong under the chip? Overdue uses the deadline date and time, the same rule as everywhere. */
export function chipMatches(chip: Chip, t: ChipTask, userId: string, now: Date, timeZone: string): boolean {
  const today = dayIn(now, timeZone);
  const notDone = t.status !== "COMPLETED" && !isVoid(t.status);
  const due = t.deadline ? dateDay(t.deadline) : null;
  switch (chip) {
    case "open":
      return notDone;
    case "week": // due in the next seven days, overdue included
      return notDone && !!due && due <= addDays(today, 7);
    case "overdue":
      return isOverdue(t, now, timeZone);
    case "waiting": // submitted to me: I'm the reviewer, or I assigned it and nobody else reviews it
      return isInReview(t.status) && (t.reviewerId === userId || (!t.reviewerId && t.assignedById === userId));
    case "blocked":
      return t.status === "ON_HOLD";
    case "done":
      return t.status === "COMPLETED";
  }
}

/** Just me = assigned to me. "Waiting on me" is about my reviews, so it ignores the scope. */
export function inScope(scope: Scope, chip: Chip | undefined, t: ChipTask, userId: string): boolean {
  return scope === "all" || chip === "waiting" || t.assigneeId === userId;
}

/** Counts per chip for the tasks in scope, and the list for the chosen chip (all tasks in scope when none is chosen). */
export function applyChips<T extends ChipTask>(tasks: T[], scope: Scope, chip: Chip | undefined, userId: string, now: Date, timeZone: string) {
  const counts = Object.fromEntries(CHIPS.map((c) => [c.key, tasks.filter((t) => inScope(scope, c.key, t, userId) && chipMatches(c.key, t, userId, now, timeZone)).length])) as Record<Chip, number>;
  const shown = tasks.filter((t) => inScope(scope, chip, t, userId) && (!chip || chipMatches(chip, t, userId, now, timeZone)));
  return { counts, shown };
}
