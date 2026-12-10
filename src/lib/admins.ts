import "server-only";
import { db } from "./db";
import type { Permission } from "./permissions";

/**
 * Whether another active person holds this admin permission. Once there is a second admin, an admin's own leave and
 * score amendments go to the other admin (live test, Dec 2026: admins approved themselves). With only one admin they
 * still can, or nothing could ever be approved.
 */
export async function otherAdminExists(userId: string, permission: Permission): Promise<boolean> {
  const n = await db.user.count({ where: { id: { not: userId }, status: "ACTIVE", role: { permissions: { has: permission } } } });
  return n > 0;
}
