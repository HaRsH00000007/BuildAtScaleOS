import "server-only";
import type { Prisma, ReviewOutcome } from "@prisma/client";
import { AuthorizationError, type CurrentUser } from "./auth";
import { db } from "./db";
import { workflowEffects } from "./ops-metrics";
import { getOrgSettings, TIME_ZONE } from "./org";
import { isTaskAssigner } from "./task-access";
import { applyAction, completionStatus, elapsedHours, TIMER_STARTS, TIMER_STOPS, type TaskAction } from "./tasks";

export type Blocker = { blockerTypeId: string; blockerNote?: string; clientAction?: string };

/** Extra input some actions carry: the blocker for Hold, the round's link and "what changed" for Complete, and the
 * reviewer's feedback for a decision. */
export type ActionInput = { blocker?: Blocker; link?: string; note?: string; feedback?: string };

const DECISION: Partial<Record<TaskAction, ReviewOutcome>> = { approve: "APPROVED", reject: "CHANGES", client_review: "CLIENT_REVIEW" };

/** The task's rights for this user: assignee, assigner (incl. project managers and tasks.manage) and reviewer. */
export async function taskRights(user: CurrentUser, task: { assigneeId: string; assignedById: string; projectId: string; reviewerId: string | null }) {
  return { isAssignee: task.assigneeId === user.id, isAssigner: await isTaskAssigner(user, task), isReviewer: task.reviewerId === user.id };
}

/**
 * The one place task status changes happen, shared by My Tasks and the Task Pipeline.
 * Applies the verified My Tasks workflow (timer, auto-approval), then the Ops Tracker fields, a TaskEvent row and the
 * review round: Complete opens a new round, a reviewer's decision answers the latest one.
 */
export async function runTaskAction(user: CurrentUser, taskId: string, action: TaskAction, input: ActionInput = {}) {
  const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
  const result = applyAction(task.status, action, await taskRights(user, task));
  if ("error" in result) throw new AuthorizationError(result.error);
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
    if (org) {
      const logged = await tx.timeEntry.aggregate({ where: { taskId: task.id }, _sum: { hours: true } });
      status = completionStatus(Number(logged._sum.hours ?? 0), {
        approvalRequired: org.taskApprovalRequired,
        autoApprove: org.autoApproveTasks,
        autoApproveMaxHours: Number(org.autoApproveMaxHours),
      });
    }
    await tx.task.update({
      where: { id: task.id },
      data: {
        status,
        // "Completed" date is when the assignee finished (shown on Pending Approval cards in the demo).
        completedDate: action === "complete" ? now : action === "revert" || action === "reject" ? null : task.completedDate,
        startedAt: TIMER_STARTS.includes(action) ? now : TIMER_STOPS.includes(action) ? null : task.startedAt,
        ...(action === "complete" && input.link ? { previewLink: input.link } : {}),
        ...workflowEffects(action, task, status, now, TIME_ZONE),
        ...(status === "ON_HOLD" && blocker ? { blockerTypeId: blocker.blockerTypeId, blockerNote: blocker.blockerNote ?? null, clientAction: blocker.clientAction ?? null } : {}),
      },
    });
    await tx.taskEvent.create({
      data: { taskId: task.id, userId: user.id, kind: "STATUS", action, fromStatus: task.status, toStatus: status, note: blocker?.blockerNote ?? input.feedback },
    });
    if (action === "complete") await openRound(tx, task, user.id, now, status === "COMPLETED", input);
    const outcome = DECISION[action];
    if (outcome) await answerRound(tx, task.id, user.id, now, outcome, input.feedback);
  });
}

/** Complete starts the next review round. Auto-approved work is answered at once. */
async function openRound(tx: Prisma.TransactionClient, task: { id: string; previewLink: string | null }, userId: string, now: Date, autoApproved: boolean, input: ActionInput) {
  const last = await tx.reviewRound.findFirst({ where: { taskId: task.id }, orderBy: { round: "desc" }, select: { round: true } });
  await tx.reviewRound.create({
    data: {
      taskId: task.id,
      round: (last?.round ?? 0) + 1,
      link: input.link ?? task.previewLink,
      note: input.note,
      submittedById: userId,
      submittedAt: now,
      ...(autoApproved ? { outcome: "APPROVED" as const, decidedAt: now, feedback: "Approved automatically (short task)" } : {}),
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
