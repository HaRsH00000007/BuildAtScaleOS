import "server-only";
import { db } from "./db";
import type { WorkCalendar } from "./work-clock";
import { workingHours } from "./work-clock";

/** Two working days (of 8 hours) with nothing happening on a task in progress (live test, Dec 2026). */
export const STUCK_HOURS = 16;

/** The person's tasks in progress with no event, comment or submission for two working days. */
export async function stuckTasks(cal: WorkCalendar, userId: string, now = new Date()) {
  const tasks = await db.task.findMany({
    where: { assigneeId: userId, status: "IN_PROGRESS" },
    select: {
      id: true,
      code: true,
      title: true,
      startDate: true,
      assignedDate: true,
      project: { select: { name: true } },
      events: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
      comments: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
    },
  });
  return tasks
    .map((t) => {
      const last = [t.events[0]?.createdAt, t.comments[0]?.createdAt, t.startDate, t.assignedDate].filter((d): d is Date => !!d).reduce((a, b) => (a > b ? a : b));
      return { ...t, last };
    })
    .filter((t) => workingHours(cal, userId, t.last, now) >= STUCK_HOURS)
    .sort((a, b) => a.last.getTime() - b.last.getTime());
}
