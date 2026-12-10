"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertPermission, AuthorizationError, can, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formObject, fromZod, toActionError, type ActionState } from "@/lib/actions";
import { resolveBlockerType } from "@/lib/blocker-types";
import { BLOCKER_NAME_MAX, NEW_BLOCKER, normaliseBlockerName, dayIn, PRIORITIES, TIME_SLOTS } from "@/lib/ops-metrics";
import { getPriorityLabels } from "@/lib/priority-labels";
import { TIME_ZONE } from "@/lib/org";
import { isTaskAssigner } from "@/lib/task-access";
import { runTaskAction } from "@/lib/task-workflow";
import { formatDue } from "@/lib/deadline-agreement";
import { canCancelTask, canDeleteTask, canEditBrief, canEditTask, canRestoreTask, needsDateReason } from "@/lib/task-admin";
import { sheetInstant } from "@/lib/ops-metrics";
import type { Prisma } from "@prisma/client";
import { answerYes, askFields, deadlineChanged, decideDate, proposeDate } from "@/lib/deadline-workflow";
import { elapsedHours, type TaskAction, type TaskStatus } from "@/lib/tasks";

/** Statuses in which the panel can hand a task to someone else. */
const REASSIGNABLE: TaskStatus[] = ["PIPELINE", "IN_PROGRESS", "ON_HOLD", "REJECTED", "DECLINED"];

// Task Pipeline actions. Status changes go through the shared workflow (same rules as My Tasks); priority and
// reviewer are assigner rights; the blocker can be edited by the assignee or an assigner. Whoever sets a blocker can
// also add a new reason to the shared list (A).

function refresh() {
  revalidatePath("/ops/pipeline");
  revalidatePath("/my-tasks");
  revalidatePath("/projects");
}

const SIMPLE_ACTIONS = ["start", "deny", "resume", "unblock", "complete", "approve", "reject", "revert", "client_review", "done"] as const;

export async function moveTask(formData: FormData) {
  const user = await assertPermission("ops.view");
  const action = z.enum(SIMPLE_ACTIONS).safeParse(formData.get("action"));
  if (!action.success) throw new AuthorizationError("Unknown action");
  await runTaskAction(user, String(formData.get("id")), action.data as TaskAction);
  refresh();
}

const blockerSchema = z
  .object({
    blockerTypeId: z.string({ message: "Choose why it is blocked" }).min(1, "Choose why it is blocked"),
    newBlocker: z.string().transform(normaliseBlockerName).optional(),
    blockerNote: z.string().max(1000).optional(),
    clientAction: z.string().max(1000).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.blockerTypeId !== NEW_BLOCKER) return;
    if (!v.newBlocker) ctx.addIssue({ code: "custom", path: ["newBlocker"], message: "Type the new blocker" });
    else if (v.newBlocker.length > BLOCKER_NAME_MAX) ctx.addIssue({ code: "custom", path: ["newBlocker"], message: `Keep it under ${BLOCKER_NAME_MAX} characters` });
  });

/** Validates the blocker form and resolves (or adds) its reason. */
async function readBlocker(formData: FormData, user: CurrentUser) {
  const userId = user.id;
  const parsed = blockerSchema.safeParse(formObject(formData));
  if (!parsed.success) return { error: fromZod(parsed.error) };
  if (parsed.data.blockerTypeId === NEW_BLOCKER && !can(user, "people.manage"))
    return { error: { error: "Please fix the highlighted fields.", fieldErrors: { blockerTypeId: ["Only an admin can add a new reason. Pick one from the list."] } } satisfies ActionState };
  const type = await resolveBlockerType(parsed.data.blockerTypeId, parsed.data.newBlocker, userId);
  if (!type) return { error: { error: "Please fix the highlighted fields.", fieldErrors: { blockerTypeId: ["Choose why it is blocked"] } } satisfies ActionState };
  return { type, blocker: { blockerTypeId: type.id, blockerNote: parsed.data.blockerNote || undefined, clientAction: parsed.data.clientAction || undefined } };
}

/** Block = the workflow's Hold, with the reason captured. */
export async function blockTask(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const read = await readBlocker(formData, user);
    if (read.error) return read.error;
    await runTaskAction(user, taskId, "hold", { blocker: read.blocker });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

export async function updateBlocker(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    if (task.status !== "ON_HOLD") return { error: "Only blocked tasks have a blocker." };
    if (task.assigneeId !== user.id && task.reviewerId !== user.id && !can(user, "settings.manage") && !(await isTaskAssigner(user, task))) throw new AuthorizationError("Only people on the task can change the blocker");
    const read = await readBlocker(formData, user);
    if (read.error) return read.error;
    const data = { blockerTypeId: read.type.id, blockerNote: read.blocker.blockerNote ?? null, clientAction: read.blocker.clientAction ?? null };
    await db.task.update({ where: { id: taskId }, data: { ...data, events: { create: { userId: user.id, kind: "BLOCKER", note: [read.type.name, data.blockerNote].filter(Boolean).join(": ") } } } });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

const notesSchema = z.object({ notes: z.string().max(2000, "Keep notes under 2000 characters").optional() });

/** The sheet's Notes / Remarks. The assignee, whoever assigned the task, or its reviewer can edit them (A). */
export async function updateNotes(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    if (task.assigneeId !== user.id && task.reviewerId !== user.id && !(await isTaskAssigner(user, task))) throw new AuthorizationError("Only the assignee, the reviewer or whoever assigned the task can edit its notes");
    const parsed = notesSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    await db.task.update({ where: { id: taskId }, data: { notes: parsed.data.notes?.trim() || null } });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

export async function setPriority(formData: FormData) {
  const user = await assertPermission("ops.view");
  const priority = z.enum(PRIORITIES as [string, ...string[]]).parse(formData.get("priority")) as (typeof PRIORITIES)[number];
  const task = await db.task.findUniqueOrThrow({ where: { id: String(formData.get("id")) } });
  if (!(await isTaskAssigner(user, task))) throw new AuthorizationError("Only whoever assigned the task or a project manager can change its priority");
  if (task.priority === priority) return;
  const label = await getPriorityLabels();
  await db.task.update({ where: { id: task.id }, data: { priority, events: { create: { userId: user.id, kind: "PRIORITY", note: `${label[task.priority]} → ${label[priority]}` } } } });
  refresh();
}

const timeSlot = z.union([z.literal(""), z.enum(TIME_SLOTS as [string, ...string[]])]);

/** The sheet's "Assigned Deadline (time)". An assigner right, like the deadline itself. */
export async function setDeadlineTime(formData: FormData) {
  const user = await assertPermission("ops.view");
  const time = timeSlot.parse(formData.get("deadlineTime") ?? "");
  const task = await db.task.findUniqueOrThrow({ where: { id: String(formData.get("id")) } });
  if (!(await isTaskAssigner(user, task))) throw new AuthorizationError("Only whoever assigned the task or a project manager can change its deadline");
  if ((time || null) === task.deadlineTime) return;
  await db.$transaction(async (tx) => {
    await tx.task.update({ where: { id: task.id }, data: { deadlineTime: time || null } });
    await deadlineChanged(tx, task, user.id, formatDue(task.deadline, time || null), new Date());
  });
  refresh();
}

const dayField = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);

/** The sheet's "Assigned Date" and "Assigned Deadline (date)", picked from a calendar. Assigner rights. One field per submit. */
export async function setTaskDates(formData: FormData) {
  const user = await assertPermission("ops.view");
  const task = await db.task.findUniqueOrThrow({ where: { id: String(formData.get("id")) } });
  if (!(await isTaskAssigner(user, task))) throw new AuthorizationError("Only whoever assigned the task or a project manager can change its dates");
  const data: { assignedDate?: Date; deadline?: Date | null } = {};
  if (formData.has("assignedDate")) {
    const day = dayField.parse(formData.get("assignedDate"));
    if (!day) throw new AuthorizationError("A task needs an assigned date");
    // assignedDate is an instant; midday UTC lands on the picked calendar day in the org's time zone (IST).
    if (dayIn(task.assignedDate, TIME_ZONE) !== day) data.assignedDate = new Date(`${day}T12:00:00Z`);
  }
  if (formData.has("deadline")) {
    const day = dayField.parse(formData.get("deadline"));
    data.deadline = day ? new Date(`${day}T00:00:00Z`) : null; // calendar date, like elsewhere
  }
  if (data.deadline !== undefined && (data.deadline?.getTime() ?? null) === (task.deadline?.getTime() ?? null)) delete data.deadline;
  if (!Object.keys(data).length) return;
  await db.$transaction(async (tx) => {
    await tx.task.update({ where: { id: task.id }, data });
    // A new deadline: asked again while in Backlog, otherwise applied and the assignee told (deadline agreement).
    if (data.deadline !== undefined) await deadlineChanged(tx, task, user.id, formatDue(data.deadline, task.deadlineTime), new Date());
  });
  refresh();
  revalidatePath("/ops/overview");
}

const previewLink = z.union([z.literal(""), z.string().trim().url("Enter a full link, starting with https://").max(2000)]);

/** The sheet's "Preview Link". The assignee, the reviewer or whoever assigned the task can set it (A). */
export async function setPreviewLink(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    if (task.assigneeId !== user.id && task.reviewerId !== user.id && !(await isTaskAssigner(user, task))) throw new AuthorizationError("Only the assignee, the reviewer or whoever assigned the task can change the preview link");
    const parsed = previewLink.safeParse(String(formData.get("previewLink") ?? "").trim());
    if (!parsed.success) return { error: parsed.error.issues[0].message };
    await db.task.update({ where: { id: task.id }, data: { previewLink: parsed.data || null } });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

/** Reassign from the task panel (review feedback): whoever assigned the task, a project manager or tasks.manage can hand
 * it to anyone active. Work not yet under review goes back to Backlog for the new assignee (the running timer is saved
 * as the old assignee's time); tasks under review or done keep their assignee. The new assignee joins the project. */
export async function setAssignee(formData: FormData) {
  const user = await assertPermission("ops.view");
  const task = await db.task.findUniqueOrThrow({ where: { id: String(formData.get("id")) }, include: { assignee: { select: { name: true } } } });
  if (!(await isTaskAssigner(user, task))) throw new AuthorizationError("Only whoever assigned the task or a project manager can change the assignee");
  if (!REASSIGNABLE.includes(task.status)) throw new AuthorizationError("A task under review or done keeps its assignee. Reopen it first.");
  const next = await db.user.findFirst({ where: { id: String(formData.get("assigneeId") ?? ""), status: "ACTIVE" }, select: { id: true, name: true } });
  if (!next) throw new AuthorizationError("Choose an active team member");
  if (next.id === task.assigneeId) return;
  if (next.id === task.reviewerId) throw new AuthorizationError("The reviewer cannot also be the assignee. Change the reviewer first.");
  await db.$transaction((tx) => reassignIn(tx, task, next, user.id, new Date()));
  refresh();
}

/** Hands the task to someone else: the running timer is saved as the old assignee's time, work goes back to Backlog
 * for the new assignee, who joins the project and is asked to confirm the deadline. */
async function reassignIn(
  tx: Prisma.TransactionClient,
  task: { id: string; status: TaskStatus; startedAt: Date | null; assigneeId: string; assignedById: string; projectId: string; assignee: { name: string } },
  next: { id: string; name: string },
  userId: string,
  now: Date,
  note?: string,
) {
  if (task.startedAt) {
    const hours = elapsedHours(task.startedAt, now);
    if (hours > 0) {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      await tx.timeEntry.create({ data: { userId: task.assigneeId, projectId: task.projectId, taskId: task.id, date, hours, note: "Timer" } });
    }
  }
  await tx.projectMember.upsert({ where: { projectId_userId: { projectId: task.projectId, userId: next.id } }, create: { projectId: task.projectId, userId: next.id, role: "MEMBER" }, update: {} });
  await tx.task.update({
    where: { id: task.id },
    data: {
      assigneeId: next.id,
      status: "PIPELINE",
      startedAt: null,
      ...askFields({ assigneeId: next.id, assignedById: task.assignedById }, now),
      events: { create: { userId, kind: "STATUS", action: "reassign", fromStatus: task.status, toStatus: "PIPELINE", note: `${task.assignee.name} → ${next.name}${note ?? ""}` } },
    },
  });
}

export async function setReviewer(formData: FormData) {
  const user = await assertPermission("ops.view");
  const task = await db.task.findUniqueOrThrow({ where: { id: String(formData.get("id")) } });
  if (!(await isTaskAssigner(user, task))) throw new AuthorizationError("Only whoever assigned the task or a project manager can choose the reviewer");
  const raw = String(formData.get("reviewerId") ?? "");
  const reviewer = raw ? await db.user.findFirst({ where: { id: raw, status: "ACTIVE" }, select: { id: true, name: true } }) : null;
  if (raw && !reviewer) throw new AuthorizationError("Choose an active team member");
  if (reviewer?.id === task.assigneeId) throw new AuthorizationError("The assignee cannot review their own task");
  if ((reviewer?.id ?? null) === task.reviewerId) return;
  await db.task.update({
    where: { id: task.id },
    data: { reviewerId: reviewer?.id ?? null, events: { create: { userId: user.id, kind: "REVIEWER", note: reviewer ? `Reviewer: ${reviewer.name}` : "Reviewer removed" } } },
  });
  refresh();
}

// ── Review rounds and comments (UI handoff: "Submit round N for review", reviewer decisions, Comment) ─────────────

const roundSchema = z.object({
  link: z.string({ required_error: "Paste the Frame.io or preview link" }).trim().url("Enter a full link, starting with https://").max(2000),
  note: z.string().max(2000, "Keep it under 2000 characters").optional(),
});

/** The assignee (or an assigner) submits the work: the workflow's Complete, carrying the link and what changed. */
export async function submitForReview(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const parsed = roundSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    await runTaskAction(user, taskId, "complete", { link: parsed.data.link, note: parsed.data.note });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

const decisionSchema = z
  .object({
    decision: z.enum(["approve", "reject", "client_review"], { errorMap: () => ({ message: "Choose a decision" }) }),
    feedback: z.string().max(2000, "Keep it under 2000 characters").optional(),
    incomplete: z
      .string()
      .optional()
      .transform((v) => v === "on"),
  })
  .refine((d) => d.decision !== "reject" || !!d.feedback, { path: ["feedback"], message: "Say what needs to change" })
  .refine((d) => !d.incomplete || d.decision === "reject", { path: ["incomplete"], message: "An incomplete version can't be approved or sent to the client. Untick it, or press Request changes." });

const finalLinkSchema = z.object({ link: z.string({ required_error: "Paste the final link" }).trim().url("Enter a full link, starting with https://").max(2000) });

/** Mark as done from Revisions: the final link is required, so the final version is on record. */
export async function markDoneWithLink(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const parsed = finalLinkSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    await runTaskAction(user, taskId, "done", { link: parsed.data.link });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

/** The reviewer's answer to the latest round: Approve, Request changes (feedback required) or Send to client review. */
export async function decideReview(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const parsed = decisionSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    await runTaskAction(user, taskId, parsed.data.decision, { feedback: parsed.data.feedback, incomplete: parsed.data.incomplete });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

const commentSchema = z.object({ body: z.string({ required_error: "Write a comment" }).min(1, "Write a comment").max(2000, "Keep it under 2000 characters") });

/** Anyone who can open the task pipeline can comment on a task. */
export async function addComment(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const parsed = commentSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    await db.taskComment.create({ data: { taskId, userId: user.id, body: parsed.data.body } });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  revalidatePath(`/my-tasks/${taskId}`);
  return {};
}

// ── Deadline agreement (live test, Dec 2026) ─────────────────────────────────────────────────────────────────────

/** The answer to the two-day nudge: "Still working on this, or blocked?". Recorded so the nudge goes quiet. */
export async function stillWorking(formData: FormData) {
  const user = await assertPermission("ops.view");
  const id = String(formData.get("id"));
  const task = await db.task.findFirst({ where: { id, assigneeId: user.id, status: "IN_PROGRESS" }, select: { id: true } });
  if (task) await db.taskEvent.create({ data: { taskId: task.id, userId: user.id, kind: "STATUS", action: "still_on" } });
  refresh();
  revalidatePath("/home");
}

/** The assignee's Yes to "Can you deliver by …?". */
export async function confirmDeadline(formData: FormData) {
  const user = await assertPermission("ops.view");
  await answerYes(user, String(formData.get("id")));
  refresh();
  revalidatePath("/home");
}

const dateRequestSchema = z.object({
  day: z.string({ required_error: "Pick a date and a time." }).min(1, "Pick a date and a time."),
  time: z.string({ required_error: "Pick a date and a time." }).min(1, "Pick a date and a time."),
  reason: z.string().max(500, "Keep the reason under 500 characters").optional(),
});

/** Propose another date (the first answer) or, with more=1, ask for more time after starting. */
export async function requestDate(taskId: string, more: boolean, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const parsed = dateRequestSchema.safeParse(formObject(formData));
    if (!parsed.success) return { error: parsed.error.issues[0].message };
    const res = await proposeDate(user, taskId, { day: parsed.data.day, time: parsed.data.time, reason: parsed.data.reason ?? "" }, more);
    if (res) return res;
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  revalidatePath("/home");
  return {};
}

/** The creator's one answer to a requested date: Accept or Keep, with an optional note. */
export async function answerDateRequest(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const choice = z.enum(["accept", "keep"]).safeParse(formData.get("choice"));
    if (!choice.success) return { error: "Accept the new date or keep the current one." };
    const note = String(formData.get("note") ?? "").slice(0, 500);
    await decideDate(user, taskId, choice.data === "accept", note);
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  revalidatePath("/home");
  return {};
}

// ── Edit, delete, cancel and the brief (live test, Dec 2026) ──────────────────────────────────────────────────────

async function adminRights(user: CurrentUser, task: { assignedById: string; projectId: string }) {
  return { isAssigner: await isTaskAssigner(user, task), isAdmin: can(user, "settings.manage") };
}

const quote = (s: string) => (s ? `: “${s}”` : "");

/** Edit task: the deadline (date and time) and the assignee. Logged in Activity; the assignee is told. */
export async function editTask(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const task = await db.task.findUniqueOrThrow({ where: { id: taskId }, include: { assignee: { select: { name: true } } } });
    if (!canEditTask(task.status, await adminRights(user, task))) return { error: "This task can't be edited now. Whoever assigned it can edit it in Backlog; an admin until it's done." };
    const day = String(formData.get("day") ?? "");
    const time = String(formData.get("time") ?? "");
    const reason = String(formData.get("reason") ?? "").trim().slice(0, 500);
    const assigneeId = String(formData.get("assigneeId") ?? task.assigneeId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return { error: "Pick a date and a time." };
    const deadline = new Date(`${day}T00:00:00Z`);
    const now = new Date();
    const moved = deadline.getTime() !== task.deadline?.getTime() || time !== task.deadlineTime;
    const swapped = assigneeId !== task.assigneeId;
    if (!moved && !swapped) return { error: "Nothing has changed yet. Change the deadline or the assignee, or press Cancel." };
    if (moved && sheetInstant(deadline, time, TIME_ZONE)! <= now) return { error: "Pick today or a later date, and a time that hasn't passed." };
    const next = swapped ? await db.user.findFirst({ where: { id: assigneeId, status: "ACTIVE" }, select: { id: true, name: true } }) : null;
    if (swapped && !next) return { error: "Choose an active team member." };
    if (next && next.id === task.reviewerId) return { error: "The reviewer can't also be the assignee. Change the reviewer first." };
    if (swapped && !REASSIGNABLE.includes(task.status)) return { error: "A task under review keeps its assignee." };
    if (needsDateReason(task.status, moved) && !reason) return { error: `Add a reason, so ${(next ?? { name: task.assignee.name }).name} knows why the deadline moved.` };
    await db.$transaction(async (tx) => {
      if (moved) await tx.task.update({ where: { id: task.id }, data: { deadline, deadlineTime: time } });
      const label = `${formatDue(task.deadline, task.deadlineTime)} → ${formatDue(deadline, time)}${quote(reason)}`;
      if (swapped) {
        await reassignIn(tx, task, next!, user.id, now, moved ? undefined : quote(reason));
        if (moved) await tx.taskEvent.create({ data: { taskId: task.id, userId: user.id, kind: "DEADLINE", action: "change", note: label } });
      } else await deadlineChanged(tx, task, user.id, label, now);
    });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  revalidatePath("/home");
  return {};
}

/** Delete: Backlog, nothing submitted. Gone for good (nothing to restore). */
export async function deleteTaskForever(formData: FormData) {
  const user = await assertPermission("ops.view");
  const task = await db.task.findUniqueOrThrow({ where: { id: String(formData.get("id")) }, include: { _count: { select: { reviewRounds: true } } } });
  if (!canDeleteTask(task.status, task._count.reviewRounds, await adminRights(user, task))) throw new AuthorizationError("Only a Backlog task with nothing submitted can be deleted. An admin can cancel it instead.");
  await db.task.delete({ where: { id: task.id } });
  refresh();
  revalidatePath("/home");
}

/** Cancel (admin): needs a reason; counted nowhere; restorable for 30 days. The running timer is saved. */
export async function cancelTask(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const task = await db.task.findUniqueOrThrow({ where: { id: taskId }, include: { _count: { select: { reviewRounds: true } } } });
    if (!canCancelTask(task.status, task._count.reviewRounds, await adminRights(user, task))) return { error: "Only an admin can cancel a task, and only while it's live." };
    const reason = String(formData.get("reason") ?? "").trim().slice(0, 500);
    if (!reason) return { error: "Add a reason, so everyone knows why." };
    const now = new Date();
    await db.$transaction(async (tx) => {
      if (task.startedAt) {
        const hours = elapsedHours(task.startedAt, now);
        if (hours > 0) await tx.timeEntry.create({ data: { userId: task.assigneeId, projectId: task.projectId, taskId: task.id, date: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())), hours, note: "Timer" } });
      }
      await tx.task.update({
        where: { id: task.id },
        data: {
          status: "CANCELLED",
          cancelledFrom: task.status,
          cancelledAt: now,
          cancelReason: reason,
          startedAt: null,
          proposedDeadline: null,
          proposedTime: null,
          proposedReason: null,
          proposedAt: null,
          events: { create: { userId: user.id, kind: "STATUS", action: "cancel", fromStatus: task.status, toStatus: "CANCELLED", note: reason } },
        },
      });
    });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  revalidatePath("/home");
  return {};
}

/** Restore a cancelled task (admin, within 30 days) to the status it had. */
export async function restoreTask(formData: FormData) {
  const user = await assertPermission("ops.view");
  const task = await db.task.findUniqueOrThrow({ where: { id: String(formData.get("id")) } });
  if (!canRestoreTask(task, new Date(), await adminRights(user, task))) throw new AuthorizationError("Only an admin can restore a cancelled task, within 30 days.");
  const back = task.cancelledFrom ?? "PIPELINE";
  await db.task.update({
    where: { id: task.id },
    data: { status: back, cancelledFrom: null, cancelledAt: null, cancelReason: null, events: { create: { userId: user.id, kind: "STATUS", action: "restore", fromStatus: "CANCELLED", toStatus: back } } },
  });
  refresh();
  revalidatePath("/home");
}

/** The brief, editable until Done by whoever assigned it or an admin. The version before is kept in Activity. */
export async function updateBrief(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("ops.view");
    const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    if (!canEditBrief(task.status, await adminRights(user, task))) return { error: "Only whoever assigned the task or an admin can change the brief, until it's done." };
    const brief = String(formData.get("brief") ?? "").trim();
    if (!brief) return { error: "The brief can't be empty." };
    if (brief.length > 4000) return { error: "Keep the brief under 4000 characters." };
    if (brief === (task.description ?? "")) return {};
    await db.task.update({ where: { id: task.id }, data: { description: brief, events: { create: { userId: user.id, kind: "BRIEF", note: task.description ?? "" } } } });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}
