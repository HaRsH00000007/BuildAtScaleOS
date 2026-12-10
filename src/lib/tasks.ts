// Task workflow, from the demo's My Tasks board (REA ev_9cab6242 "Assigned to me", ev_49bd5a9c "Assigned by me").
// Verified buttons per column:
//   assignee  — Pipeline: Start, Complete, Deny · In Progress: Hold, Complete · On Hold: Resume
//   assigner  — Pipeline: Complete, Edit, Delete, Reassign · In Progress: Complete, Edit, Delete
//               Pending Approval: Approve, Reject · Completed: Revert · On Hold: Edit, Delete · Declined: Reassign
// Assumed: Rejected tasks go back to the assignee via Resume; Complete always goes to Pending Approval.
// UI handoff (buildatscale-os-ui.zip): the task's reviewer can Approve, Request changes (reject) or Send to client review;
// a task in Client Review is then approved or sent back the same way.

export type TaskStatus = "PIPELINE" | "IN_PROGRESS" | "PENDING_APPROVAL" | "COMPLETED" | "ON_HOLD" | "REJECTED" | "DECLINED" | "CLIENT_REVIEW" | "CANCELLED";
export type TaskAction = "start" | "deny" | "hold" | "unblock" | "complete" | "approve" | "reject" | "revert" | "resume" | "client_review" | "done";
export type TaskCommand = TaskAction | "edit" | "delete" | "reassign";
type Actor = "assignee" | "assigner" | "either" | "reviewer" | "final_reviewer" | "anyone_on_task";

const TRANSITIONS: Record<TaskAction, { from: TaskStatus[]; to: TaskStatus; by: Actor; label: string }> = {
  start: { from: ["PIPELINE"], to: "IN_PROGRESS", by: "assignee", label: "Start" },
  deny: { from: ["PIPELINE"], to: "DECLINED", by: "assignee", label: "Deny" },
  // One "Blocked" (live test, Dec 2026: Hold and Block were two buttons for the same thing). The assignee, whoever
  // assigned it, its reviewer or an admin can mark it blocked while it is being worked on, and unblock it again.
  hold: { from: ["PIPELINE", "IN_PROGRESS", "REJECTED"], to: "ON_HOLD", by: "anyone_on_task", label: "Mark blocked" },
  unblock: { from: ["ON_HOLD"], to: "IN_PROGRESS", by: "anyone_on_task", label: "Unblock" },
  resume: { from: ["REJECTED"], to: "IN_PROGRESS", by: "assignee", label: "Resume" },
  complete: { from: ["PIPELINE", "IN_PROGRESS"], to: "PENDING_APPROVAL", by: "either", label: "Complete" },
  approve: { from: ["PENDING_APPROVAL", "CLIENT_REVIEW"], to: "COMPLETED", by: "reviewer", label: "Approve" },
  reject: { from: ["PENDING_APPROVAL", "CLIENT_REVIEW"], to: "REJECTED", by: "reviewer", label: "Reject" },
  revert: { from: ["COMPLETED"], to: "IN_PROGRESS", by: "assigner", label: "Revert" },
  client_review: { from: ["PENDING_APPROVAL"], to: "CLIENT_REVIEW", by: "reviewer", label: "Send to client review" },
  // Review feedback (Nov 2026): the reviewer can close a task as Done from the status dropdown without a review round.
  // Tasks under review are closed with Approve instead.
  done: { from: ["PIPELINE", "IN_PROGRESS", "ON_HOLD", "REJECTED"], to: "COMPLETED", by: "final_reviewer", label: "Mark as done" },
};

/** Non-status commands available to the assigner, per column (verified). */
const ASSIGNER_COMMANDS: Record<TaskStatus, ("edit" | "delete" | "reassign")[]> = {
  PIPELINE: ["edit", "delete", "reassign"],
  IN_PROGRESS: ["edit", "delete"],
  PENDING_APPROVAL: [],
  COMPLETED: [],
  ON_HOLD: ["edit", "delete"],
  REJECTED: ["edit", "delete"],
  DECLINED: ["reassign"],
  CLIENT_REVIEW: [],
  CANCELLED: [],
};

export const COMMAND_LABEL: Record<TaskCommand, string> = {
  ...(Object.fromEntries(Object.entries(TRANSITIONS).map(([k, v]) => [k, v.label])) as Record<TaskAction, string>),
  edit: "Edit",
  delete: "Delete",
  reassign: "Reassign",
};
export const ACTION_LABEL = COMMAND_LABEL;

export interface TaskActorContext {
  isAssignee: boolean;
  isAssigner: boolean; // includes project managers and users with tasks.manage
  isReviewer?: boolean; // the task's chosen reviewer
  hasReviewer?: boolean; // the task has a chosen reviewer (otherwise whoever assigned it reviews)
  isAdmin?: boolean; // settings.manage (Management)
}

/**
 * Who decides on a task (approve, request changes, client review, mark as done): its chosen reviewer, or whoever
 * assigned it when nobody else reviews it, or an admin. Never the assignee themselves, unless they are an admin
 * (live test, Dec 2026: an assignee approved their own task while someone else was its reviewer).
 */
const isDecider = (ctx: TaskActorContext) => {
  if (ctx.isAdmin) return true;
  if (ctx.isAssignee) return false;
  return (ctx.hasReviewer ?? !!ctx.isReviewer) ? !!ctx.isReviewer : ctx.isAssigner;
};

const permitted = (by: Actor, ctx: TaskActorContext) =>
  by === "anyone_on_task"
    ? ctx.isAssignee || ctx.isAssigner || !!ctx.isReviewer || !!ctx.isAdmin
    : by === "either"
    ? ctx.isAssignee || ctx.isAssigner
    : by === "assignee"
      ? ctx.isAssignee
      : by === "reviewer" || by === "final_reviewer"
        ? isDecider(ctx)
        : ctx.isAssigner;

export function allowedActions(status: TaskStatus, ctx: TaskActorContext): TaskAction[] {
  return (Object.keys(TRANSITIONS) as TaskAction[]).filter((a) => TRANSITIONS[a].from.includes(status) && permitted(TRANSITIONS[a].by, ctx));
}

/** The status an action moves a task to. */
export const actionTarget = (action: TaskAction): TaskStatus => TRANSITIONS[action].to;

export function allowedCommands(status: TaskStatus, ctx: TaskActorContext): TaskCommand[] {
  return [...allowedActions(status, ctx), ...(ctx.isAssigner ? ASSIGNER_COMMANDS[status] : [])];
}

export const canEditTask = (status: TaskStatus, ctx: TaskActorContext) => ctx.isAssigner && ASSIGNER_COMMANDS[status].includes("edit");
export const canDeleteTask = (status: TaskStatus, ctx: TaskActorContext) => ctx.isAssigner && ASSIGNER_COMMANDS[status].includes("delete");
export const canReassignTask = (status: TaskStatus, ctx: TaskActorContext) => ctx.isAssigner && ASSIGNER_COMMANDS[status].includes("reassign");

/** Next status, or an error message when the transition is not allowed. */
export function applyAction(status: TaskStatus, action: TaskAction, ctx: TaskActorContext): { status: TaskStatus } | { error: string } {
  const t = TRANSITIONS[action];
  if (!t) return { error: "Unknown action" };
  if (!t.from.includes(status)) return { error: `Cannot ${t.label.toLowerCase()} a task that is ${status.replace("_", " ").toLowerCase()}` };
  if (!permitted(t.by, ctx))
    return {
      error:
        t.by === "assignee"
          ? "Only the assignee can do this"
          : t.by === "reviewer"
            ? "Only the task's reviewer or an admin can do this"
            : t.by === "final_reviewer"
              ? "Only the task's reviewer or an admin can mark it as done"
              : "Only the person who assigned the task can do this",
    };
  return { status: t.to };
}

/** The timer runs while a task is In Progress (demo shows "Started at …" with a running clock). */
export const TIMER_STARTS: TaskAction[] = ["start", "resume", "unblock", "revert"];
export const TIMER_STOPS: TaskAction[] = ["hold", "complete", "done"];

/** Hours between two instants, rounded to the minute and capped at 24 h per stint. */
export function elapsedHours(from: Date, to: Date): number {
  const minutes = Math.max(0, Math.round((to.getTime() - from.getTime()) / 60000));
  return Math.min(24, minutes / 60);
}

/** Time can be logged manually while work is happening (assumption). */
export const LOGGABLE: TaskStatus[] = ["IN_PROGRESS", "PENDING_APPROVAL", "CLIENT_REVIEW", "ON_HOLD", "REJECTED"];

/**
 * Status after "Complete": without "Need Approval for Tasks" a task is completed at once; otherwise it waits for its
 * reviewer. Auto-approving short tasks was removed (review feedback, Nov 2026): it closed work nobody had reviewed and
 * never reached the reviewer's "Waiting on me".
 */
export function completionStatus(rules: { approvalRequired: boolean }): TaskStatus {
  return rules.approvalRequired ? "PENDING_APPROVAL" : "COMPLETED";
}
