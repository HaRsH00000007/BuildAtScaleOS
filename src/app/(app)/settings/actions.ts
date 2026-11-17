"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertPermission, AuthorizationError, getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formObject, fromZod, toActionError, type ActionState } from "@/lib/actions";
import { sanitizePermissions } from "@/lib/permissions";

const orgSchema = z.object({
  name: z.string({ required_error: "Name is required" }).min(2, "At least 2 characters").max(80),
  taskApprovalRequired: z.enum(["on"]).optional(),
  autoApproveTasks: z.enum(["on"]).optional(),
  autoApproveMaxHours: z.coerce.number({ invalid_type_error: "Enter hours" }).min(0, "0 or more").max(100, "At most 100"),
});

export async function saveOrgSettings(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await assertPermission("settings.manage");
    const parsed = orgSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const data = {
      name: parsed.data.name,
      taskApprovalRequired: parsed.data.taskApprovalRequired === "on",
      autoApproveTasks: parsed.data.autoApproveTasks === "on",
      autoApproveMaxHours: parsed.data.autoApproveMaxHours,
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
