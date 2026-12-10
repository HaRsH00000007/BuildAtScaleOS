import "server-only";
import type { Prisma, ReviewOutcome } from "@prisma/client";
import { AuthorizationError, can, type CurrentUser } from "./auth";
import { db } from "./db";
import { confirmDate } from "./deadline-workflow";
import { workflowEffects } from "./ops-metrics";
import { getOrgSettings, TIME_ZONE } from "./org";
import { isTaskAssigner } from "./task-access";
import { applyAction, completionStatus, elapsedHours, TIMER_STARTS, TIMER_STOPS, type TaskAction } from "./tasks";

export type Blocker = { blockerTypeId: string; blockerNote?: string; clientAction?: string };

/** Extra input some actions carry: the blocker for Hold, the round's link and "what changed" for Complete, and the
 * reviewer's feedback for a decision; incomplete marks a sent-back round as not a real submission. */
export type ActionInput = { blocker?: Blocker; link?: string; note?: string; feedback?: string; incomplete?: boolean };

const DECISION: Partial<Record<TaskAction, ReviewOutcome>> = { approve: "APPROVED", reject: "CHANGES", client_review: "CLIENT_REVIEW" };

/** The task's rights for this user: assignee, assigner (incl. project managers and tasks.manage), reviewer and admin. */
export async function taskRights(user: CurrentUser, task: { assigneeId: string; assignedById: string; projectId: string; reviewerId: string | null }) {
  return {
    isAssignee: task.assigneeId === user.id,
    isAssigner: await isTaskAssigner(user, task),
    isReviewer: task.reviewerId === user.id,
    hasReviewer: !!task.reviewerId,
    isAdmin: can(user, "settings.manage"),
  };
}

/**
 * The one place task status changes happen, shared by My Tasks and the Task Pipeline.
 * Applies the verified My Tasks workflow (timer, approval), then the Ops Tracker fields, a TaskEvent row and the
 * review round: Complete opens a new round, a reviewer's decision answers the latest one.
 */
export async function runTaskAction(user: CurrentUser, taskId: string, action: TaskAction, input: ActionInput = {}) {
  const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
  const result = applyAction(task.status, action, await taskRights(user, task));
  if ("error" in result) throw new AuthorizationError(result.error);
  if (input.incomplete && action !== "reject") throw new AuthorizationError("Only a sent-back round can be marked incomplete");
  // Mark as done from Revisions needs the final link, so the final version is on record (live test, Dec 2026).
  if (action === "done" && task.status === "REJECTED" && !input.link) throw new AuthorizationError("Add the final link before marking it done.");
  // Work submitted by someone else (an admin or whoever assigned it) is recorded as on behalf of the assignee.
  const onBehalf = action === "complete" && user.id !== task.assigneeId ? (await db.user.findUnique({ where: { id: task.assigneeId }, select: { name: true } }))?.name : undefined;
  const now = new Date();
  const org = action === "complete" ? await getOrgSettings() : null;
  const { blocker } = input;
  await db.$transaction(async (tx) => {
    let status = result.status;
    // Stopping the timer saves the stint as time spent by the assignee.
    if (TIMER_STOPS.includes(action) && task.startedAt) {
      const hours = elapsedHours(task.startedAt, now);
      if (hours > 0) {
        await tx.timeEntry.create({
          data: {
            userId: task.assigneeId,
            projectId: task.projectId,
            taskId: task.id,
            date: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())),
            hours,
            note: "Timer",
          },
        });
      }
    }
    // Approval is always on (live test, Dec 2026: the toggle was removed).
    if (org) status = completionStatus({ approvalRequired: true });
    // Unblocking a task that was never started puts it back in Backlog rather than starting it.
    if (action === "unblock" && !task.startDate) status = "PIPELINE";
    await tx.task.update({
      where: { id: task.id },
      data: {
        status,
        // "Completed" date is when the assignee finished (shown on Pending Approval cards in the demo).
        completedDate: action === "complete" || (action === "done" && !task.completedDate) ? now : action === "revert" || action === "reject" ? null : task.completedDate,
        startedAt: TIMER_STARTS.includes(action) ? now : TIMER_STOPS.includes(action) ? null : task.startedAt,
        ...((action === "complete" || action === "done") && input.link ? { previewLink: input.link } : {}),
        ...workflowEffects(action, task, status, now, TIME_ZONE),
        ...(status === "ON_HOLD" && blocker ? { blockerTypeId: blocker.blockerTypeId, blockerNote: blocker.blockerNote ?? null, clientAction: blocker.clientAction ?? null } : {}),
      },
    });
    await tx.taskEvent.create({
      data: { taskId: task.id, userId: user.id, kind: "STATUS", action, fromStatus: task.status, toStatus: status, note: blocker?.blockerNote ?? input.feedback ?? (onBehalf ? `on behalf of ${onBehalf}` : undefined) },
    });
    if (action === "complete") await openRound(tx, task, onBehalf ? task.assigneeId : user.id, now, status === "COMPLETED" ? "Approval is switched off in Settings" : null, input);
    // The final link of Mark as done is kept as an approved round.
    if (action === "done" && input.link) await openRound(tx, task, task.assigneeId, now, "Marked as done with the final link", input);
    const outcome = input.incomplete ? "INCOMPLETE" : DECISION[action];
    if (outcome) await answerRound(tx, task.id, user.id, now, outcome, input.feedback);
    if (input.incomplete) await uncountSubmission(tx, task.id);
    // Pressing Start answers an open deadline question with yes.
    if (action === "start") await confirmDate(tx, task, user.id, now, "confirm_start");
  });
}

/** Complete starts the next review round. Without approval (Settings) the round is answered at once. */
async function openRound(tx: Prisma.TransactionClient, task: { id: string; previewLink: string | null }, userId: string, now: Date, autoApproved: string | null, input: ActionInput) {
  const last = await tx.reviewRound.findFirst({ where: { taskId: task.id }, orderBy: { round: "desc" }, select: { round: true } });
  await tx.reviewRound.create({
    data: {
      taskId: task.id,
      round: (last?.round ?? 0) + 1,
      link: input.link ?? task.previewLink,
      note: input.note,
      submittedById: userId,
      submittedAt: now,
      ...(autoApproved ? { outcome: "APPROVED" as const, decidedAt: now, feedback: autoApproved } : {}),
    },
  });
}

/** A reviewer's (or the client stage's) answer goes on the latest round. Tasks completed before rounds existed have none. */
async function answerRound(tx: Prisma.TransactionClient, taskId: string, userId: string, now: Date, outcome: ReviewOutcome, feedback?: string) {
  const round = await tx.reviewRound.findFirst({ where: { taskId }, orderBy: { round: "desc" } });
  if (!round) return;
  await tx.reviewRound.update({
    where: { id: round.id },
    data: {
      outcome,
      feedback: feedback ?? round.feedback,
      decidedById: userId,
      // The wait is measured to the reviewer's first answer; a later client decision keeps it.
      decidedAt: round.decidedAt ?? now,
    },
  });
}

/** An incomplete round doesn't count toward on-time: if no earlier round was a real submission, the 1st submission is
 * cleared so the next one stamps it. */
async function uncountSubmission(tx: Prisma.TransactionClient, taskId: string) {
  const rounds = await tx.reviewRound.findMany({ where: { taskId }, orderBy: { round: "asc" }, select: { outcome: true } });
  if (rounds.slice(0, -1).some((r) => r.outcome !== "INCOMPLETE")) return;
  await tx.task.update({ where: { id: taskId }, data: { firstSubmittedDate: null, firstSubmittedTime: null } });
}
