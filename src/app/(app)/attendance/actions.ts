"use server";

import { revalidatePath } from "next/cache";
import { AuthorizationError, getCurrentUser } from "@/lib/auth";
import { clockIn, clockOut } from "@/lib/attendance-data";
import { loadWorkCalendar } from "@/lib/work-calendar";

async function me() {
  const user = await getCurrentUser();
  if (!user) throw new AuthorizationError("Sign in first.");
  return user;
}

export async function clockInAction() {
  const user = await me();
  await clockIn(await loadWorkCalendar(), user.id);
  revalidatePath("/", "layout");
}

export async function clockOutAction() {
  const user = await me();
  await clockOut(user.id);
  revalidatePath("/", "layout");
}
