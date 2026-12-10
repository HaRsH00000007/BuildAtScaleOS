import "server-only";
import type { Prisma } from "@prisma/client";
import { AuthorizationError, can, type CurrentUser } from "./auth";
import { db } from "./db";
import { answerBy, canAskMoreTime, dateState, formatDue, judgeDate, needsAsk, type DateInput } from "./deadline-agreement";
import { TIME_ZONE } from "./org";
import { isTaskAssigner } from "./task-access";
import { loadWorkCalendar } from "./work-calendar";

// The database side of the deadline agreement (rules in deadline-agreement.ts). Every step writes a DEADLINE event:
// Activity shows how the date was agreed and the Inbox tells the other side.

type Tx = Prisma.TransactionClient;
const quoted = (s: string | null | undefined) => (s?.trim() ? `: “${s.trim()}”` : "");

async function loadTask(taskId: string) {
  return db.task.findUniqueOrThrow({ where: { id: taskId }, include: { assignedBy: { select: { name: true } } } });
}

async function event(tx: Tx, taskId: string, userId: string, action: string, note: string | null) {
  await tx.taskEvent.create({ data: { taskId, userId, kind: "DEADLINE", action, note } });
}

/** Fields that open a fresh question to the assignee (a new task, or a new date while still in Backlog). */
export const askFields = (t: { assigneeId: string; assignedById: string }, now: Date) =>
  needsAsk(t)
    ? { dateAskedAt: now, dateAgreedAt: null, ...clearProposal }
    : { dateAskedAt: null, dateAgreedAt: now, ...clearProposal };

const clearProposal = { proposedDeadline: null, proposedTime: null, proposedReason: null, proposedAt: null, proposalMoreTime: false };

/** The assignee's Yes (or Start, which counts as yes). Nothing happens when there is no open question. */
export async function confirmDate(tx: Tx, task: { id: string; dateAskedAt: Date | null; dateAgreedAt: Date | null; proposedAt: Date | null; deadline: Date | null; deadlineTime: string | null }, userId: string, now: Date, via: "confirm" | "confirm_start" | "auto_confirm") {
  if (dateState(task) !== "ask") return;
  await tx.task.update({ where: { id: task.id }, data: { dateAgreedAt: now } });
  await event(tx, task.id, userId, via, formatDue(task.deadline, task.deadlineTime));
}

export async function answerYes(user: CurrentUser, taskId: string) {
  const task = await loadTask(taskId);
  if (task.assigneeId !== user.id) throw new AuthorizationError("Only the assignee can confirm the deadline");
  if (dateState(task) !== "ask") throw new AuthorizationError("This deadline has already been answered");
  await db.$transaction((tx) => confirmDate(tx, task, user.id, new Date(), "confirm"));
}

/**
 * The assignee proposes another date (first answer) or asks for more time (after starting). An earlier date applies
 * at once; the same date is a Yes; a later one waits for the creator and counts as an extension request.
 */
export async function proposeDate(user: CurrentUser, taskId: string, input: DateInput, more: boolean): Promise<{ error: string } | void> {
  const task = await loadTask(taskId);
  if (task.assigneeId !== user.id) throw new AuthorizationError("Only the assignee can ask for another date");
  const now = new Date();
  if (more ? !canAskMoreTime(task, now, TIME_ZONE) : dateState(task) !== "ask") return { error: more ? "You can ask for more time once work has started, before the deadline, while nothing else is waiting." : "This deadline has already been answered." };
  const judged = judgeDate(task, input, more, now, TIME_ZONE, task.assignedBy.name);
  if ("error" in judged) return judged;
  const label = formatDue(judged.deadline, judged.time);
  await db.$transaction(async (tx) => {
    if (judged.kind === "same") return confirmDate(tx, task, user.id, now, "confirm");
    if (judged.kind === "earlier") {
      await tx.task.update({ where: { id: task.id }, data: { deadline: judged.deadline, deadlineTime: judged.time, dateAgreedAt: now, ...clearProposal } });
      return event(tx, task.id, user.id, "earlier", `${label}${quoted(input.reason)}`);
    }
    await tx.task.update({
      where: { id: task.id },
      data: { proposedDeadline: judged.deadline, proposedTime: judged.time, proposedReason: input.reason.trim(), proposedAt: now, proposalMoreTime: more, extensionCount: { increment: 1 } },
    });
    await event(tx, task.id, user.id, more ? "more_time" : "propose", `${label}${quoted(input.reason)}`);
  });
}

/** Who answers a date request: whoever assigned the task (a project manager or tasks.manage), or an admin. */
export async function canDecideDate(user: CurrentUser, task: { assigneeId: string; assignedById: string; projectId: string }) {
  if (task.assigneeId === user.id && !can(user, "settings.manage")) return false;
  return can(user, "settings.manage") || (await isTaskAssigner(user, task));
}

/** The creator's one answer: accept the requested date, or keep the current one. An optional note goes with it. */
export async function decideDate(user: CurrentUser, taskId: string, accept: boolean, note: string) {
  const task = await loadTask(taskId);
  if (!(await canDecideDate(user, task))) throw new AuthorizationError("Only whoever assigned the task can answer this request");
  if (dateState(task) !== "requested") throw new AuthorizationError("This request has already been answered");
  await db.$transaction((tx) => settleRequest(tx, task, user.id, new Date(), accept ? "accept" : "keep", note));
}

type Requested = { id: string; deadline: Date | null; deadlineTime: string | null; proposedDeadline: Date | null; proposedTime: string | null };

async function settleRequest(tx: Tx, task: Requested, userId: string, now: Date, action: "accept" | "keep" | "auto_accept", note = "") {
  const accepted = action !== "keep";
  const label = accepted ? formatDue(task.proposedDeadline, task.proposedTime) : formatDue(task.deadline, task.deadlineTime);
  await tx.task.update({
    where: { id: task.id },
    data: { ...(accepted ? { deadline: task.proposedDeadline, deadlineTime: task.proposedTime } : {}), dateAgreedAt: now, ...clearProposal },
  });
  await event(tx, task.id, userId, action, `${label}${quoted(note)}`);
}

/**
 * Questions and requests left unanswered for a working day settle by themselves: the deadline counts as confirmed, a
 * requested date is accepted. Run when pages that show tasks load (there is no scheduler); cheap when nothing is due.
 */
export async function settleDeadlines(now = new Date()) {
  const roughly = new Date(now.getTime() - 8 * 3_600_000); // nothing younger than 8 wall-clock hours can be due
  const open = await db.task.findMany({
    where: { OR: [{ dateAskedAt: { lte: roughly }, dateAgreedAt: null, proposedAt: null }, { proposedAt: { lte: roughly } }] },
    select: { id: true, assigneeId: true, assignedById: true, reviewerId: true, deadline: true, deadlineTime: true, dateAskedAt: true, dateAgreedAt: true, proposedAt: true, proposedDeadline: true, proposedTime: true },
    take: 200,
  });
  if (!open.length) return;
  const cal = await loadWorkCalendar();
  for (const t of open) {
    const state = dateState(t);
    if (state === "ask" && answerBy(cal, t.assigneeId, t.dateAskedAt!) <= now) {
      await db.$transaction((tx) => confirmDate(tx, t, t.assigneeId, now, "auto_confirm"));
    } else if (state === "requested" && answerBy(cal, t.assignedById, t.proposedAt!) <= now) {
      await db.$transaction((tx) => settleRequest(tx, t, t.assignedById, now, "auto_accept"));
    }
  }
}

/**
 * The creator changes the deadline from the task panel. Still in Backlog and not started: the assignee is asked again,
 * like a new task. Otherwise it applies at once and the assignee is told (they may then ask for more time). Either
 * way a waiting request is closed.
 */
export async function deadlineChanged(tx: Tx, task: { id: string; status: string; startDate: Date | null; assigneeId: string; assignedById: string }, userId: string, label: string, now: Date) {
  const fresh = task.status === "PIPELINE" && !task.startDate;
  await tx.task.update({ where: { id: task.id }, data: fresh ? askFields(task, now) : { dateAgreedAt: now, ...clearProposal } });
  await event(tx, task.id, userId, "change", label);
}
