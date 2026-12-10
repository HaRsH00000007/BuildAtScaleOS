import type { TaskStatus } from "./tasks";

// Edit, delete, cancel and the brief (live test report, Dec 2026). Pure rules; the actions are in ops/pipeline/actions.ts.
//
//   · Edit task (deadline and assignee): an admin while the task is live; whoever assigned it only in Backlog. Moving
//     the deadline after work started needs a reason the assignee sees.
//   · Delete: in Backlog with nothing submitted, by an admin or whoever assigned it. Gone for good.
//   · Cancel: an admin, any other live task, with a reason. Counted nowhere; an admin can restore it for 30 days.
//   · Brief: whoever assigned it or an admin, until Done. Each change keeps the version before in Activity.

export const RESTORE_DAYS = 30;

export type AdminRights = { isAssigner: boolean; isAdmin: boolean };

/** Still being worked on or reviewed: not Done, Declined or Cancelled. */
export const isLive = (s: TaskStatus) => s !== "COMPLETED" && s !== "DECLINED" && s !== "CANCELLED";

export function canEditTask(status: TaskStatus, r: AdminRights): boolean {
  if (!isLive(status)) return false;
  return r.isAdmin || (r.isAssigner && status === "PIPELINE");
}

export function canDeleteTask(status: TaskStatus, rounds: number, r: AdminRights): boolean {
  return status === "PIPELINE" && rounds === 0 && (r.isAdmin || r.isAssigner);
}

export function canCancelTask(status: TaskStatus, rounds: number, r: AdminRights): boolean {
  return r.isAdmin && isLive(status) && !canDeleteTask(status, rounds, r);
}

export function canRestoreTask(t: { status: TaskStatus; cancelledAt: Date | null }, now: Date, r: AdminRights): boolean {
  return r.isAdmin && t.status === "CANCELLED" && !!t.cancelledAt && now.getTime() - t.cancelledAt.getTime() <= RESTORE_DAYS * 86_400_000;
}

export const canEditBrief = (status: TaskStatus, r: AdminRights) => (r.isAdmin || r.isAssigner) && status !== "COMPLETED" && status !== "CANCELLED";

/** The deadline moves after work started: the assignee must be told why. */
export const needsDateReason = (status: TaskStatus, moved: boolean) => moved && status !== "PIPELINE";
