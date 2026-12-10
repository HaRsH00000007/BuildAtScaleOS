import "server-only";
import { can, type CurrentUser } from "./auth";
import { listBlockerTypes } from "./blocker-types";
import { db } from "./db";
import { getPriorityLabels } from "./priority-labels";

/** Projects the user may create tasks on (the active ones they are on, or all for tasks.manage), with members, the lead
 * (default reviewer) and the project's clients (shown on the form), plus everyone who can be assigned or review: any
 * active person, since anyone may assign a task to anyone (review feedback). Assigning someone adds them to the
 * project. */
export async function taskFormOptions(user: CurrentUser) {
  const [projects, taskTypes, assetFormats, blockerTypes, people, priorityLabels] = await Promise.all([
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
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    getPriorityLabels(),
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
    // Only admins add to the shared lists (live test, Dec 2026: members' "test format" entries ended up in them).
    canAddLists: can(user, "people.manage"),
    people,
    priorityLabels,
  };
}

export type TaskFormOptions = Awaited<ReturnType<typeof taskFormOptions>>;
