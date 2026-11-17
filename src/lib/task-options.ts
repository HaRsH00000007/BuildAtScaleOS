import "server-only";
import { can, type CurrentUser } from "./auth";
import { listBlockerTypes } from "./blocker-types";
import { db } from "./db";

/** Projects the user may create tasks on, with members (assignees and reviewers), the lead (default reviewer) and the
 * project's clients (shown on the form), plus the task form's lists. */
export async function taskFormOptions(user: CurrentUser) {
  const [projects, taskTypes, assetFormats, blockerTypes] = await Promise.all([
    db.project.findMany({
      where: { status: "ACTIVE", ...(can(user, "tasks.manage") ? {} : { members: { some: { userId: user.id } } }) },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        client: { select: { name: true } },
        otherClients: { select: { client: { select: { name: true } } } },
        members: { orderBy: [{ role: "desc" }, { user: { name: "asc" } }], select: { role: true, user: { select: { id: true, name: true } } } },
      },
    }),
    db.taskType.findMany({ orderBy: [{ department: { name: "asc" } }, { name: "asc" }], include: { department: { select: { name: true } } } }),
    db.assetFormat.findMany({ orderBy: { createdAt: "asc" }, select: { name: true } }),
    listBlockerTypes(),
  ]);
  return {
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      clients: [p.client.name, ...p.otherClients.map((c) => c.client.name)],
      leadId: p.members.find((m) => m.role === "MANAGER")?.user.id ?? null,
      members: p.members.map((m) => m.user),
    })),
    taskTypes: taskTypes.map((t) => ({ id: t.id, name: t.name, department: t.department.name })),
    assetFormats: assetFormats.map((a) => a.name),
    blockerTypes,
  };
}

export type TaskFormOptions = Awaited<ReturnType<typeof taskFormOptions>>;
