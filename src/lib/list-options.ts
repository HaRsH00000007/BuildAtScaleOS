import "server-only";
import { db } from "./db";
import { matchName } from "./list-names";
import { DEFAULT_ROLES } from "./permissions";

export { cleanName, NEW_OPTION } from "./list-names";

// Find-or-create for the "+ Add new…" dropdown options. Names are compared without case, so nothing is added twice.

export async function findOrCreateAssetFormat(name: string) {
  const existing = matchName(await db.assetFormat.findMany({ select: { id: true, name: true } }), name);
  return existing ?? db.assetFormat.create({ data: { name }, select: { id: true, name: true } });
}

/** A role added from Add person starts with the Employee permissions; an admin widens it in Settings › Roles. */
export async function findOrCreateRole(name: string) {
  const existing = matchName(await db.role.findMany({ select: { id: true, name: true } }), name);
  return existing ?? db.role.create({ data: { name, description: "Added from Add person", permissions: DEFAULT_ROLES.Employee!.permissions }, select: { id: true, name: true } });
}

export async function findOrCreateDepartment(name: string) {
  const existing = matchName(await db.department.findMany({ select: { id: true, name: true } }), name);
  return existing ?? db.department.create({ data: { name }, select: { id: true, name: true } });
}
