"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AuthorizationError, can, getCurrentUser, type CurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formObject, fromZod, toActionError, type ActionState } from "@/lib/actions";
import { PRIORITIES, sheetInstant, TIME_SLOTS } from "@/lib/ops-metrics";
import { TIME_ZONE } from "@/lib/org";
import { cleanName, findOrCreateAssetFormat, NEW_OPTION } from "@/lib/list-options";
import { canViewProject } from "@/lib/projects";
import { isTaskAssigner } from "@/lib/task-access";
import { canDeleteTask, canEditTask, canReassignTask, LOGGABLE, type TaskAction } from "@/lib/tasks";
import { runTaskAction } from "@/lib/task-workflow";
import { askFields } from "@/lib/deadline-workflow";

async function signedIn() {
  const user = await getCurrentUser();
  if (!user) throw new AuthorizationError("Not signed in");
  return user;
}

const taskSchema = z.object({
  title: z.string({ required_error: "Describe the task" }).min(3, "At least 3 characters").max(200),
  description: z.string().max(4000).optional(),
  projectId: z.string({ required_error: "Choose a project" }),
  assigneeId: z.string({ required_error: "Choose an assignee" }),
  reviewerId: z.string().optional(),
  taskTypeId: z.string().optional(),
  deadline: z.coerce.date().optional(),
  deadlineTime: z.enum(TIME_SLOTS as [string, ...string[]]).optional(),
  estimatedHours: z.coerce.number().min(0).max(1000).optional(),
  priority: z.enum(PRIORITIES as [string, ...string[]]).default("NORMAL"),
  assetFormat: z.string().max(80).optional(),
  newAssetFormat: z.string().max(60).optional(),
  notes: z.string().max(2000, "Keep notes under 2000 characters").optional(),
  hideFromClientReport: z
    .string()
    .optional()
    .transform((v) => v === "on"),
});

type TaskInput = z.infer<typeof taskSchema>;
const fieldError = (field: string, message: string): ActionState => ({ fieldErrors: { [field]: [message] }, error: "Please fix the highlighted fields." });

/** The task fields the form saves, with blanks cleared. */
function taskData(d: TaskInput) {
  return {
    title: d.title,
    description: d.description ?? null,
    projectId: d.projectId,
    assigneeId: d.assigneeId,
    reviewerId: d.reviewerId ?? null,
    taskTypeId: d.taskTypeId ?? null,
    deadline: d.deadline ?? null,
    deadlineTime: d.deadlineTime ?? null,
    estimatedHours: d.estimatedHours ?? null,
    priority: d.priority as (typeof PRIORITIES)[number],
    assetFormat: d.assetFormat ?? null,
    notes: d.notes ?? null,
    hideFromClientReport: d.hideFromClientReport,
  };
}

/** Only same-site paths, so a crafted returnTo cannot send people elsewhere. */
function safePath(raw: FormDataEntryValue | null): string | null {
  const s = typeof raw === "string" ? raw : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.includes("\\") ? s : null;
}

function withQuery(path: string, add: Record<string, string>) {
  const url = new URL(path, "http://x");
  for (const [k, v] of Object.entries(add)) url.searchParams.set(k, v);
  return url.pathname + url.search;
}

/** Checks the form and settles the asset format (a new one typed on the form is added to the shared list, or matched to
 * an existing one whatever its case). Anyone may assign a task to anyone active (review feedback); the assignee and
 * reviewer are added to the project so they can open it. */
async function checkTaskInput(user: CurrentUser, data: TaskInput): Promise<ActionState | { assetFormat: string | null }> {
  if (!(await canViewProject(user, data.projectId))) throw new AuthorizationError("You are not on this project");
  const assignee = await db.user.findFirst({ where: { id: data.assigneeId, status: "ACTIVE" }, select: { id: true } });
  if (!assignee) return fieldError("assigneeId", "Choose an active team member");
  if (data.reviewerId) {
    if (data.reviewerId === data.assigneeId) return fieldError("reviewerId", "The assignee cannot review their own task");
    const reviewer = await db.user.findFirst({ where: { id: data.reviewerId, status: "ACTIVE" }, select: { id: true } });
    if (!reviewer) return fieldError("reviewerId", "Choose an active team member");
  }
  if (data.assetFormat === NEW_OPTION) {
    if (!can(user, "people.manage")) return fieldError("assetFormat", "Only an admin can add a new format. Pick one from the list.");
    const typed = cleanName(data.newAssetFormat);
    if (!typed) return fieldError("newAssetFormat", "Type the new asset format (2 to 60 characters)");
    return { assetFormat: (await findOrCreateAssetFormat(typed)).name };
  }
  if (data.assetFormat && !(await db.assetFormat.findUnique({ where: { name: data.assetFormat } }))) return fieldError("assetFormat", "Choose an asset format from the list");
  return { assetFormat: data.assetFormat ?? null };
}

/** Puts the task's assignee and reviewer on its project (as members) so they can open it. */
async function addToProject(projectId: string, userIds: (string | null | undefined)[]) {
  for (const userId of new Set(userIds.filter((u): u is string => !!u))) {
    await db.projectMember.upsert({ where: { projectId_userId: { projectId, userId } }, create: { projectId, userId, role: "MEMBER" }, update: {} });
  }
}

export async function createTask(_: ActionState, formData: FormData): Promise<ActionState> {
  let created: { id: string; code: string; projectId: string };
  try {
    const user = await signedIn();
    const parsed = taskSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    // A new task needs a due date and time, and not one already past (live test, Dec 2026).
    if (!parsed.data.deadline) return fieldError("deadline", "Pick a due date and a time.");
    if (!parsed.data.deadlineTime) return fieldError("deadlineTime", "Pick a due date and a time.");
    if (sheetInstant(parsed.data.deadline, parsed.data.deadlineTime, TIME_ZONE)! <= new Date()) return fieldError("deadline", "Pick today or a later date, and a time that hasn't passed.");
    const checked = await checkTaskInput(user, parsed.data);
    if (!("assetFormat" in checked)) return checked;
    // A blocker picked on the form creates the task On hold, with that reason (UI handoff: More options › Blocker).
    const blockerId = String(formData.get("blockerTypeId") ?? "");
    const blocker = blockerId ? await db.blockerType.findUnique({ where: { id: blockerId }, select: { id: true } }) : null;
    if (blockerId && !blocker) return fieldError("blockerTypeId", "Choose a blocker from the list");
    created = await db.task.create({
      data: {
        ...taskData(parsed.data),
        assetFormat: checked.assetFormat,
        assignedById: user.id,
        // The assignee is asked once to confirm the date (unless they assigned it to themselves).
        ...askFields({ assigneeId: parsed.data.assigneeId, assignedById: user.id }, new Date()),
        ...(blocker ? { status: "ON_HOLD" as const, blockerTypeId: blocker.id } : {}),
      },
      select: { id: true, code: true, projectId: true },
    });
    await addToProject(created.projectId, [parsed.data.assigneeId, parsed.data.reviewerId]);
  } catch (err) {
    return toActionError(err);
  }
  revalidatePath("/my-tasks");
  revalidatePath("/ops/pipeline");
  revalidatePath("/projects", "layout");
  // Back to where the form was opened: the Tasks screen opens the new task's panel; "Create another" reopens the form.
  const back = safePath(formData.get("returnTo"));
  if (formData.get("createAnother") === "on") redirect(withQuery(back ?? "/ops/pipeline", { new: "1", projectId: created.projectId, created: created.code }));
  if (back) redirect(back.startsWith("/ops/pipeline") ? withQuery(back, { task: created.code }) : back);
  redirect(`/my-tasks/${created.id}`);
}

export async function updateTask(id: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await signedIn();
    const task = await db.task.findUniqueOrThrow({ where: { id } });
    const ctx = { isAssignee: task.assigneeId === user.id, isAssigner: await isTaskAssigner(user, task) };
    const parsed = taskSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const reassigned = parsed.data.assigneeId !== task.assigneeId;
    if (reassigned && !canReassignTask(task.status, ctx)) return { error: "This task cannot be reassigned in its current state." };
    if (!reassigned && !canEditTask(task.status, ctx)) return { error: "This task cannot be edited in its current state." };
    const checked = await checkTaskInput(user, parsed.data);
    if (!("assetFormat" in checked)) return checked;
    await addToProject(parsed.data.projectId, [parsed.data.assigneeId, parsed.data.reviewerId]);
    await db.task.update({
      where: { id },
      data: {
        ...(reassigned ? { events: { create: { userId: user.id, kind: "STATUS", action: "reassign", fromStatus: task.status, toStatus: "PIPELINE" } } } : {}),
        ...taskData(parsed.data),
        assetFormat: checked.assetFormat,
        // Reassigned (incl. Declined) tasks go back to the new assignee's pipeline.
        ...(reassigned ? { status: "PIPELINE", startedAt: null } : {}),
      },
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidatePath("/my-tasks");
  redirect(`/my-tasks/${id}`);
}

export async function transitionTask(formData: FormData) {
  const user = await signedIn();
  await runTaskAction(user, String(formData.get("id")), String(formData.get("action")) as TaskAction);
  revalidatePath("/my-tasks");
  revalidatePath("/projects");
  revalidatePath("/ops/pipeline");
}

export async function deleteTask(formData: FormData) {
  const user = await signedIn();
  const task = await db.task.findUniqueOrThrow({ where: { id: String(formData.get("id")) } });
  const ctx = { isAssignee: task.assigneeId === user.id, isAssigner: await isTaskAssigner(user, task) };
  if (!canDeleteTask(task.status, ctx)) throw new AuthorizationError("This task cannot be deleted by you in its current state");
  await db.task.delete({ where: { id: task.id } });
  revalidatePath("/my-tasks");
  redirect("/my-tasks");
}

const timeSchema = z.object({
  date: z.coerce.date({ errorMap: () => ({ message: "Enter a date" }) }).refine((d) => d <= new Date(), "Time cannot be logged in the future"),
  hours: z.coerce.number({ invalid_type_error: "Enter hours" }).gt(0, "More than 0").max(24, "At most 24 hours a day"),
  note: z.string().max(500).optional(),
});

export async function logTime(taskId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await signedIn();
    const task = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    if (task.assigneeId !== user.id) throw new AuthorizationError("Only the assignee can log time on this task");
    if (!LOGGABLE.includes(task.status)) return { error: "Start the task before logging time." };
    const parsed = timeSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const dayStart = new Date(Date.UTC(parsed.data.date.getUTCFullYear(), parsed.data.date.getUTCMonth(), parsed.data.date.getUTCDate()));
    const dayTotal = await db.timeEntry.aggregate({ where: { userId: user.id, date: dayStart }, _sum: { hours: true } });
    if (Number(dayTotal._sum.hours ?? 0) + parsed.data.hours > 24) return { fieldErrors: { hours: ["More than 24 hours logged for this day"] }, error: "Please fix the highlighted fields." };
    await db.timeEntry.create({
      data: { userId: user.id, projectId: task.projectId, taskId, date: dayStart, hours: parsed.data.hours, note: parsed.data.note },
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidatePath(`/my-tasks/${taskId}`);
  revalidatePath("/projects");
  return {};
}

export async function deleteTimeEntry(formData: FormData) {
  const user = await signedIn();
  const entry = await db.timeEntry.findUniqueOrThrow({ where: { id: String(formData.get("id")) } });
  if (entry.userId !== user.id) throw new AuthorizationError("You can only delete your own time");
  await db.timeEntry.delete({ where: { id: entry.id } });
  revalidatePath("/my-tasks");
  revalidatePath("/projects");
}
