"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

/** Mark all read: everything up to now stops counting as unread. */
export async function markAllRead(): Promise<void> {
  const user = await requireUser();
  await db.user.update({ where: { id: user.id }, data: { inboxReadAt: new Date() } });
  revalidatePath("/", "layout");
}
