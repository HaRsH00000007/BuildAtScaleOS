import "server-only";
import { cache } from "react";
import { db } from "./db";
import { PRIORITIES, PRIORITY_LABEL, type Priority } from "./ops-metrics";

// Settings › Lists › Manage priorities: admins rename the four priority levels (Critical, High, Medium, Low). The levels
// themselves stay fixed, because sorting, scores and reports rank tasks by them.

export const PRIORITY_NAME_MAX = 30;

/** The priority names in use: the saved ones, falling back to the defaults. Cached per request. */
export const getPriorityLabels = cache(async (): Promise<Record<Priority, string>> => {
  const org = await db.orgSettings.findUnique({ where: { id: "org" }, select: { priorityLabels: true } });
  return mergePriorityLabels(org?.priorityLabels);
});

export function mergePriorityLabels(saved: unknown): Record<Priority, string> {
  const labels = { ...PRIORITY_LABEL };
  if (saved && typeof saved === "object") {
    for (const p of PRIORITIES) {
      const v = (saved as Record<string, unknown>)[p];
      if (typeof v === "string" && v.trim()) labels[p] = v.trim();
    }
  }
  return labels;
}
