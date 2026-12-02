"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertPermission, AuthorizationError, getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formObject, fromZod, toActionError, type ActionState } from "@/lib/actions";
import { sanitizePermissions } from "@/lib/permissions";
import { cleanName, matchName } from "@/lib/list-names";
import { PRIORITIES, PRIORITY_LABEL } from "@/lib/ops-metrics";
import { PRIORITY_NAME_MAX } from "@/lib/priority-labels";

const orgSchema = z.object({
  name: z.string({ required_error: "Name is required" }).min(2, "At least 2 characters").max(80),
  taskApprovalRequired: z.enum(["on"]).optional(),
});

export async function saveOrgSettings(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await assertPermission("settings.manage");
    const parsed = orgSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const data = {
      name: parsed.data.name,
      taskApprovalRequired: parsed.data.taskApprovalRequired === "on",
      autoApproveTasks: false, // removed (review feedback): every submission waits for its reviewer
    };
    await db.orgSettings.upsert({ where: { id: "org" }, create: { id: "org", ...data }, update: data });
  } catch (err) {
    return toActionError(err);
  }
  revalidatePath("/", "layout");
  return {};
}

const roleSchema = z.object({
  name: z.string({ required_error: "Name is required" }).min(2, "At least 2 characters").max(60),
  description: z.string().max(200).optional(),
});

/** Create (no id) or update a role and its permissions. */
export async function saveRole(id: string | null, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await assertPermission("settings.manage");
    const parsed = roleSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const permissions = sanitizePermissions(formData.getAll("permissions").map(String));
    // Keep at least one way back into Settings: nobody may remove settings.manage from their own role.
    const own = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { roleId: true } });
    if (id === own.roleId && !permissions.includes("settings.manage")) throw new AuthorizationError("You cannot remove Settings access from your own role.");
    const data = { name: parsed.data.name, description: parsed.data.description ?? null, permissions };
    if (id) await db.role.update({ where: { id }, data });
    else await db.role.create({ data });
  } catch (err) {
    return toActionError(err);
  }
  revalidatePath("/settings");
  return {};
}

export async function deleteRole(formData: FormData) {
  await assertPermission("settings.manage");
  const id = String(formData.get("id"));
  const role = await db.role.findUniqueOrThrow({ where: { id }, include: { _count: { select: { users: true } } } });
  if (role.isSystem || role._count.users > 0) throw new AuthorizationError("Only unused custom roles can be deleted");
  await db.role.delete({ where: { id } });
  revalidatePath("/settings");
}

// ── UI handoff (Settings.html): Team and roles, Lists, Profile and notifications ─────────────────────────────────

/** Team and roles: the Access dropdown changes a person's role. Nobody changes their own (that could lock them out). */
export async function setPersonRole(formData: FormData) {
  const user = await assertPermission("people.manage");
  const userId = String(formData.get("userId"));
  const roleId = String(formData.get("roleId"));
  if (userId === user.id) throw new AuthorizationError("You cannot change your own access.");
  if (!(await db.role.findUnique({ where: { id: roleId } }))) throw new AuthorizationError("That role no longer exists.");
  await db.user.update({ where: { id: userId }, data: { roleId } });
  revalidatePath("/settings");
  revalidatePath("/people");
}

const profileSchema = z.object({
  phone: z.string().max(30, "Keep it under 30 characters").optional(),
  morningSummary: z.enum(["WHATSAPP", "EMAIL", "OFF"]).default("OFF"),
});

/** Profile and notifications: anyone can edit their own. */
export async function saveProfile(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    if (!user) throw new AuthorizationError("Not signed in");
    const parsed = profileSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    await db.user.update({
      where: { id: user.id },
      data: { phone: parsed.data.phone ?? null, morningSummary: parsed.data.morningSummary, notifyMe: formData.get("notifyMe") === "on", calendarSync: formData.get("calendarSync") === "on" },
    });
  } catch (err) {
    return toActionError(err);
  }
  revalidatePath("/settings");
  return {};
}

const LIST_NAME_MAX = 60;
function listName(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim().replace(/\s+/g, " ");
  return name.length >= 2 && name.length <= LIST_NAME_MAX ? name : null;
}

async function saveListItem(write: () => Promise<unknown>) {
  try {
    await write();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") redirect("/settings?tab=lists&error=duplicate");
    throw err;
  }
  revalidatePath("/settings");
  revalidatePath("/ops/pipeline");
}

export async function addAssetFormat(formData: FormData) {
  await assertPermission("people.manage");
  const name = listName(formData);
  if (!name) redirect("/settings?tab=lists&error=name");
  await saveListItem(() => db.assetFormat.create({ data: { name } }));
}

/** Tasks keep the format text they were saved with. */
export async function deleteAssetFormat(formData: FormData) {
  await assertPermission("people.manage");
  await saveListItem(() => db.assetFormat.delete({ where: { id: String(formData.get("id")) } }));
}

export async function addBlockerReason(formData: FormData) {
  const user = await assertPermission("people.manage");
  const name = listName(formData);
  if (!name) redirect("/settings?tab=lists&error=name");
  await saveListItem(() => db.blockerType.create({ data: { name, createdById: user.id } }));
}

/** Tasks blocked for this reason keep their note; the reason itself is cleared from them. */
export async function deleteBlockerReason(formData: FormData) {
  await assertPermission("people.manage");
  await saveListItem(() => db.blockerType.delete({ where: { id: String(formData.get("id")) } }));
}

// ── Review feedback (Nov 2026): Manage priorities and the Departments section ─────────────────────────────────────

/** Names for the four priority levels. Empty = the default name; names must differ from each other. */
export async function savePriorityLabels(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await assertPermission("people.manage");
    const labels: Record<string, string> = {};
    const fieldErrors: Record<string, string[]> = {};
    const seen = new Map<string, string>();
    for (const p of PRIORITIES) {
      const raw = String(formData.get(`label_${p}`) ?? "").trim().replace(/\s+/g, " ");
      const name = raw || PRIORITY_LABEL[p];
      if (name.length > PRIORITY_NAME_MAX) fieldErrors[`label_${p}`] = [`Keep it under ${PRIORITY_NAME_MAX} characters`];
      const key = name.toLowerCase();
      if (seen.has(key)) fieldErrors[`label_${p}`] = ["Two levels cannot have the same name"];
      seen.set(key, p);
      labels[p] = name;
    }
    if (Object.keys(fieldErrors).length) return { error: "Please fix the highlighted fields.", fieldErrors };
    await db.orgSettings.upsert({ where: { id: "org" }, create: { id: "org", priorityLabels: labels }, update: { priorityLabels: labels } });
  } catch (err) {
    return toActionError(err);
  }
  revalidatePath("/", "layout");
  redirect("/settings?tab=lists");
}

const DEPARTMENT_NAME_MAX = 80;

/** Add (no id) or edit a department: name, managers and designations (Harmony's Add Department, trimmed down). */
export async function saveDepartment(id: string | null, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await assertPermission("people.manage");
    const name = cleanName(String(formData.get("name") ?? ""), DEPARTMENT_NAME_MAX);
    if (!name) return { error: "Please fix the highlighted fields.", fieldErrors: { name: [`Names need 2 to ${DEPARTMENT_NAME_MAX} characters`] } };
    const clash = matchName(await db.department.findMany({ where: id ? { id: { not: id } } : {}, select: { id: true, name: true } }), name);
    if (clash) return { error: "Please fix the highlighted fields.", fieldErrors: { name: [`${clash.name} already exists`] } };
    const managerIds = [...new Set(formData.getAll("managerIds").map(String).filter(Boolean))];
    const managers = (await db.user.findMany({ where: { id: { in: managerIds }, status: "ACTIVE" }, select: { id: true } })).map((u) => u.id);
    const designations: string[] = [];
    for (const raw of formData.getAll("designations").map(String)) {
      const d = cleanName(raw, 80);
      if (d && !matchName(designations.map((n) => ({ name: n })), d)) designations.push(d);
    }
    const data = { name, designations, managers: { deleteMany: {}, create: managers.map((userId) => ({ userId })) } };
    if (id) await db.department.update({ where: { id }, data });
    else await db.department.create({ data: { name, designations, managers: { create: managers.map((userId) => ({ userId })) } } });
  } catch (err) {
    return toActionError(err);
  }
  revalidatePath("/settings");
  revalidatePath("/departments");
  redirect("/settings?tab=departments");
}

export async function deleteDepartmentFromSettings(formData: FormData) {
  await assertPermission("people.manage");
  // Members keep working without a department; the department's task types are removed from tasks.
  await db.department.delete({ where: { id: String(formData.get("id")) } });
  revalidatePath("/settings");
  revalidatePath("/departments");
}
