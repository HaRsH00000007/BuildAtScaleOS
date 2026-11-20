// Balanced appraisal score (UI handoff: Performance.html, Main.html leaderboard). Pure: callers pass tasks, "now" and
// the time zone. The handoff's formula:
//   35 × completion rate + 35 × on-time rate + 15 × first-pass rate
//   + speed (1 to 8 pts: 10 − average turnaround hours ÷ 15)
//   + workload (7 pts up to 5 active tasks, minus 1.2 per extra task).
// Tiers: 85+ Tier 1, 70+ Tier 2, 50+ Tier 3. A month's tasks are the ones due in it (taskMonth), like the pipeline.
import { sheetSla, taskMonth, turnaroundHours, type SheetTask } from "./ops-metrics";
import type { TaskStatus } from "./tasks";

export type ScoreTask = SheetTask & { assigneeId: string; revisionCount: number };

export type ScorePart = { key: "completion" | "onTime" | "firstPass" | "speed" | "workload"; name: string; basis: string; pts: number; max: number };

export type MonthScore = {
  month: string; // YYYY-MM
  score: number;
  tier: string;
  parts: ScorePart[];
  counted: number; // tasks due in the month, declined ones left out
  done: number; // approved
  late: number; // handed in after the due date and time
  onTimeRate: number | null; // %
  firstPassRate: number | null; // %
  avgHours: number | null; // average turnaround of approved work
  active: number;
};

/** Work with the assignee or waiting on review: what the workload part counts. */
export const ACTIVE_STATUSES: TaskStatus[] = ["IN_PROGRESS", "REJECTED", "ON_HOLD", "PENDING_APPROVAL", "CLIENT_REVIEW"];
export const WORKLOAD_FREE_TASKS = 5;
export const SCORE_TARGET = 80;

export function tierFor(score: number): string {
  if (score >= 85) return "Tier 1";
  if (score >= 70) return "Tier 2";
  if (score >= 50) return "Tier 3";
  return "Tier 4";
}

export const TIER_NAME: Record<string, string> = { "Tier 1": "Top Performer", "Tier 2": "Strong", "Tier 3": "Developing", "Tier 4": "Needs support" };

const round1 = (n: number) => Math.round(n * 10) / 10;
const pct = (n: number, d: number) => (d ? (n / d) * 100 : null);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function speedPoints(avgHours: number | null): number {
  if (avgHours == null) return 0;
  return Math.min(8, Math.max(1, 10 - avgHours / 15));
}

export function workloadPoints(active: number): number {
  return Math.max(0, 7 - Math.max(0, active - WORKLOAD_FREE_TASKS) * 1.2);
}

/**
 * One person's score for one month. Returns null when nothing was due that month. Parts with nothing to measure yet
 * (no finished work) score 0, so the score only rises as work is handed in.
 */
export function monthScore(tasks: ScoreTask[], month: string, now: Date, timeZone: string, activeNow?: number): MonthScore | null {
  const due = tasks.filter((t) => t.status !== "DECLINED" && taskMonth(t, timeZone) === month);
  if (!due.length) return null;
  const done = due.filter((t) => t.status === "COMPLETED");
  let onTime = 0;
  let late = 0;
  for (const t of due) {
    const sla = sheetSla(t, now, timeZone);
    if (sla === "ON_TIME") onTime++;
    else if (sla === "LATE") late++;
  }
  const firstPass = done.filter((t) => t.revisionCount === 0).length;
  const hours = done.map((t) => turnaroundHours(t)).filter((h): h is number => h != null);
  const avgHours = hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : null;
  // The live month counts what is on the person's desk today; a past month counts what is still open from it.
  const active = activeNow ?? due.filter((t) => ACTIVE_STATUSES.includes(t.status)).length;

  const completionRate = pct(done.length, due.length);
  const onTimeRate = pct(onTime, onTime + late);
  const firstPassRate = pct(firstPass, done.length);
  const parts: ScorePart[] = [
    { key: "completion", name: "Completion", basis: `${done.length} of ${plural(due.length, "task")} done`, pts: 0.35 * (completionRate ?? 0), max: 35 },
    {
      key: "onTime",
      name: "On-time delivery",
      basis: onTimeRate == null ? "Nothing handed in yet" : `${Math.round(onTimeRate)}% on time`,
      pts: 0.35 * (onTimeRate ?? 0),
      max: 35,
    },
    {
      key: "firstPass",
      name: "First-pass quality",
      basis: done.length ? `${firstPass} of ${done.length} with no revisions` : "Nothing approved yet",
      pts: 0.15 * (firstPassRate ?? 0),
      max: 15,
    },
    { key: "speed", name: "Speed", basis: avgHours == null ? "No approved work yet" : `${Math.round(avgHours)} h average turnaround`, pts: speedPoints(avgHours), max: 8 },
    { key: "workload", name: "Workload", basis: plural(active, "active task"), pts: workloadPoints(active), max: 7 },
  ].map((p) => ({ ...p, pts: round1(p.pts) })) as ScorePart[];
  const score = round1(parts.reduce((a, p) => a + p.pts, 0));
  return {
    month,
    score,
    tier: tierFor(score),
    parts,
    counted: due.length,
    done: done.length,
    late,
    onTimeRate,
    firstPassRate,
    avgHours,
    active,
  };
}

export type BoardRow = { userId: string; name: string; score: number; tier: string; rank: number };

/** Leaderboard: everyone with work due in the month, highest score first; ties share a rank. */
export function leaderboard(people: { id: string; name: string }[], tasks: ScoreTask[], month: string, now: Date, timeZone: string, activeNow?: Map<string, number>): BoardRow[] {
  const rows = people
    .map((p) => {
      const s = monthScore(
        tasks.filter((t) => t.assigneeId === p.id),
        month,
        now,
        timeZone,
        activeNow?.get(p.id) ?? 0,
      );
      return s ? { userId: p.id, name: p.name, score: s.score, tier: s.tier, rank: 0 } : null;
    })
    .filter((r): r is BoardRow => !!r)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  rows.forEach((r, i) => (r.rank = i > 0 && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1));
  return rows;
}

/** Months from `from` to `to` inclusive, oldest first (YYYY-MM). */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** "2026-11" → "1 Dec": the day a month's score locks. */
export function lockDayLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const next = new Date(Date.UTC(m === 12 ? y + 1 : y, m % 12, 1));
  return `1 ${next.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })}`;
}
