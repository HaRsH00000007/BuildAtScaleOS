"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertPermission, AuthorizationError, getCurrentUser } from "@/lib/auth";
import { formObject, fromZod, toActionError, type ActionState } from "@/lib/actions";
import { db } from "@/lib/db";
import { approveLeave, declineLeave, undoLeaveDecision } from "@/lib/leave";
import { dateDay } from "@/lib/ops-metrics";
import { todayUtc } from "@/lib/org";
import { loadWorkCalendar } from "@/lib/work-calendar";
import { otherAdminExists } from "@/lib/admins";
import { leaveDays } from "@/lib/work-clock";
import { addDays, formatClock, hoursOn, parseHm } from "@/lib/work-clock";

// Time off and hours (UI handoff, Dec 2026). Anyone asks for time off or different hours for themselves; admins
// (settings.manage) approve, decline or undo, and manage holidays, working hours and custom hours.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const day = (msg: string) => z.string({ required_error: msg }).regex(DAY, msg);
const time = (msg: string) => z.string({ required_error: msg }).regex(HM, msg);
const asDate = (d: string) => new Date(`${d}T00:00:00Z`);

function refresh() {
  revalidatePath("/leave");
  revalidatePath("/settings", "layout");
  revalidatePath("/home");
  revalidatePath("/ops/pipeline");
}

const leaveSchema = z
  .object({
    from: day("Pick the first day off"),
    to: day("Pick the last day off"),
    half: z.enum(["FULL", "HALF"]).default("FULL"),
    start: z.string().regex(HM, "Pick the time your half day starts").optional(),
    end: z.string().regex(HM, "Pick the time your half day ends").optional(),
    note: z.string().max(1000).optional(),
    backupReviewerId: z.string().optional(),
  })
  .refine((v) => v.to >= v.from, { message: "The last day can't be before the first day.", path: ["to"] })
  .refine((v) => v.from !== v.to || v.half !== "HALF" || (v.start && v.end), { message: "Pick the hours you'll be off.", path: ["start"] })
  .refine((v) => v.from !== v.to || v.half !== "HALF" || !v.start || !v.end || parseHm(v.end) > parseHm(v.start), { message: "The end time must be after the start time.", path: ["end"] });

const hoursSchema = z
  .object({
    start: time("Pick a start time"),
    end: time("Pick an end time"),
    from: day("Pick the date these hours start from"),
    until: z.string().regex(DAY).optional(),
    note: z.string().max(1000).optional(),
  })
  // An end before the start is an overnight shift, e.g. 8 PM to 2 AM.
  .refine((v) => parseHm(v.end) !== parseHm(v.start), { message: "The start and end times can't be the same.", path: ["end"] })
  .refine((v) => !v.until || v.until >= v.from, { message: "The end date can't be before the start date.", path: ["until"] });

/** Send a time off or different-hours request for approval. */
export async function requestLeave(_: ActionState, formData: FormData): Promise<ActionState> {
  let id: string;
  try {
    const user = await getCurrentUser();
    if (!user) throw new AuthorizationError("Sign in first.");
    const raw = formObject(formData);
    if (raw.kind === "HOURS") {
      const parsed = hoursSchema.safeParse(raw);
      if (!parsed.success) return { ...fromZod(parsed.error), error: parsed.error.issues[0]?.message };
      const v = parsed.data;
      const row = await db.leaveRequest.create({
        data: { userId: user.id, kind: "HOURS", fromDate: asDate(v.from), toDate: v.until ? asDate(v.until) : null, startTime: v.start, endTime: v.end, note: v.note ?? null },
      });
      id = row.id;
    } else {
      const parsed = leaveSchema.safeParse(raw);
      if (!parsed.success) return { ...fromZod(parsed.error), error: parsed.error.issues[0]?.message };
      const v = parsed.data;
      // A half day applies only to a single day; its hours must sit inside the person's working hours that day.
      const half = v.from === v.to ? v.half : "FULL";
      if (half === "HALF") {
        const h = hoursOn(await loadWorkCalendar(), user.id, v.from);
        const s = parseHm(v.start!);
        const e = parseHm(v.end!);
        if (s < h.start || e > h.end) return { error: `Pick hours inside your working hours that day, ${formatClock(h.start)} to ${formatClock(h.end)}.` };
        if (s === h.start && e === h.end) return { error: "Those hours are your whole day. Pick Full day instead." };
      }
      // Nothing to take off: a Sunday-only or holiday-only request went through (live test, Dec 2026).
      if (leaveDays(await loadWorkCalendar(), { from: v.from, to: v.to, half }) === 0) return { error: "Those days are already off (Sundays or holidays). Pick at least one working day.", fieldErrors: { from: ["No working days in these dates"] } };
      const overlap = await db.leaveRequest.findFirst({ where: { userId: user.id, kind: "TIME_OFF", status: { in: ["PENDING", "APPROVED"] }, fromDate: { lte: asDate(v.to) }, toDate: { gte: asDate(v.from) } } });
      if (overlap) return { error: "You already have time off asked for or approved on some of these days." };
      const people = new Set((await db.user.findMany({ where: { status: "ACTIVE" }, select: { id: true } })).map((p) => p.id));
      const plan: Record<string, string> = {};
      for (const [k, val] of formData.entries()) {
        if (!k.startsWith("plan:") || typeof val !== "string") continue;
        if (val === "keep" || (people.has(val) && val !== user.id)) plan[k.slice(5)] = val;
      }
      const backup = v.backupReviewerId && people.has(v.backupReviewerId) && v.backupReviewerId !== user.id ? v.backupReviewerId : null;
      const row = await db.leaveRequest.create({
        data: { userId: user.id, kind: "TIME_OFF", fromDate: asDate(v.from), toDate: asDate(v.to), half, startTime: half === "HALF" ? v.start : null, endTime: half === "HALF" ? v.end : null, note: v.note ?? null, backupReviewerId: backup, plan },
      });
      id = row.id;
    }
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  redirect(`/leave?sent=${id}`);
}

/** A person withdraws their own request while it still waits. */
export async function withdrawLeave(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) throw new AuthorizationError("Sign in first.");
  await db.leaveRequest.deleteMany({ where: { id: String(formData.get("id")), userId: user.id, status: "PENDING" } });
  refresh();
}

// ── Admin: approve, decline, undo ────────────────────────────────────────────────────────────────────────────────

/** An admin's own request goes to the other admin once there is one. */
async function assertNotOwn(requestId: string, adminId: string) {
  const req = await db.leaveRequest.findUnique({ where: { id: requestId }, select: { userId: true } });
  if (req?.userId === adminId && (await otherAdminExists(adminId, "settings.manage"))) throw new AuthorizationError("Another admin decides on your own request.");
}

export async function approveLeaveRequest(formData: FormData) {
  const admin = await assertPermission("settings.manage");
  const plan: Record<string, string> = {};
  for (const [k, val] of formData.entries()) if (k.startsWith("plan:") && typeof val === "string") plan[k.slice(5)] = val;
  await assertNotOwn(String(formData.get("id")), admin.id);
  await approveLeave(String(formData.get("id")), admin.id, plan);
  refresh();
}

export async function declineLeaveRequest(formData: FormData) {
  const admin = await assertPermission("settings.manage");
  await assertNotOwn(String(formData.get("id")), admin.id);
  await declineLeave(String(formData.get("id")), admin.id);
  refresh();
}

export async function undoLeaveRequest(formData: FormData) {
  const admin = await assertPermission("settings.manage");
  await assertNotOwn(String(formData.get("id")), admin.id);
  await undoLeaveDecision(String(formData.get("id")), admin.id);
  refresh();
}

// ── Admin: working hours, holidays, custom hours (Settings › Working hours and holidays) ───────────────────────────

const hoursOrgSchema = z
  .object({ dayStart: time("Pick when the day starts"), dayEnd: time("Pick when the day ends") })
  .refine((v) => parseHm(v.dayEnd) > parseHm(v.dayStart), { message: "The day must end after it starts.", path: ["dayEnd"] });

export async function saveWorkingHours(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await assertPermission("settings.manage");
    const parsed = hoursOrgSchema.safeParse(formObject(formData));
    if (!parsed.success) return { ...fromZod(parsed.error), error: parsed.error.issues[0]?.message };
    const workDays = [...new Set(formData.getAll("workDays").map(Number))].filter((d) => d >= 0 && d <= 6).sort();
    if (!workDays.length) return { error: "Pick at least one working day." };
    const data = { dayStart: parsed.data.dayStart, dayEnd: parsed.data.dayEnd, workDays };
    await db.orgSettings.upsert({ where: { id: "org" }, create: { id: "org", ...data }, update: data });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

const holidaySchema = z.object({ date: day("Pick a date"), name: z.string({ required_error: "Type a name" }).min(2, "Type a name").max(60) });

export async function addHoliday(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await assertPermission("settings.manage");
    const parsed = holidaySchema.safeParse(formObject(formData));
    if (!parsed.success) return { error: "Pick a date and type a name to add a holiday." };
    try {
      await db.holiday.create({ data: { date: asDate(parsed.data.date), name: parsed.data.name } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { error: "There is already a holiday on that date." };
      throw e;
    }
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  return {};
}

export async function removeHoliday(formData: FormData) {
  await assertPermission("settings.manage");
  await db.holiday.deleteMany({ where: { id: String(formData.get("id")) } });
  refresh();
}

const customSchema = z
  .object({
    userId: z.string({ required_error: "Pick a person" }).min(1, "Pick a person"),
    start: time("Pick a start time"),
    end: time("Pick an end time"),
    from: day("Pick the date these hours start from"),
    until: z.string().regex(DAY).optional(),
  })
  // An end before the start is an overnight shift, e.g. 8 PM to 2 AM.
  .refine((v) => parseHm(v.end) !== parseHm(v.start), { message: "The start and end times can't be the same.", path: ["end"] })
  .refine((v) => !v.until || v.until >= v.from, { message: "The end date can't be before the start date.", path: ["until"] });

/** Add (no id) or change someone's custom hours. Admins only; no approval needed. */
export async function saveCustomHours(id: string | null, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await assertPermission("settings.manage");
    const parsed = customSchema.safeParse(formObject(formData));
    if (!parsed.success) return { ...fromZod(parsed.error), error: parsed.error.issues[0]?.message };
    const v = parsed.data;
    const person = await db.user.findFirst({ where: { id: v.userId, status: "ACTIVE" }, select: { id: true } });
    if (!person) return { error: "Pick an active team member." };
    const data = { userId: v.userId, startTime: v.start, endTime: v.end, fromDate: asDate(v.from), untilDate: v.until ? asDate(v.until) : null };
    if (id) await db.customHours.update({ where: { id }, data });
    else await db.customHours.create({ data });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  redirect("/settings?tab=hours");
}

/** Removing someone's custom hours puts them back on the standard hours from today; past days keep the hours they had. */
export async function removeCustomHours(formData: FormData) {
  await assertPermission("settings.manage");
  const row = await db.customHours.findUnique({ where: { id: String(formData.get("id")) } });
  if (!row) return;
  const today = dateDay(todayUtc());
  if (row.untilDate && dateDay(row.untilDate) < today) return; // already over
  if (dateDay(row.fromDate) >= today) await db.customHours.delete({ where: { id: row.id } });
  else await db.customHours.update({ where: { id: row.id }, data: { untilDate: asDate(addDays(today, -1)) } });
  refresh();
}
