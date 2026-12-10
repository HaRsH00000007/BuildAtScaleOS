// Balanced appraisal score (UI handoff: Performance.html, Main.html leaderboard). Pure: callers pass tasks, "now" and
// the time zone. The handoff's formula (Dec 2026, fair time tracking):
//   32 × completion rate + 33 × on-time rate + 15 × first-pass rate
//   + speed (1 to 8 pts: 10 − average turnaround in working hours ÷ 15)
//   + workload (7 pts up to 5 active tasks, minus 1.2 per extra task)
//   + review responsiveness (5 × share of reviews answered within 8 working hours; full points with none to answer).
// Tiers: 85+ Tier 1, 70+ Tier 2, 50+ Tier 3. A month's tasks are the ones due in it (taskMonth), like the pipeline.
// On time is judged on the 1st submission, so a due date that passes while the work is under review never counts
// against the assignee.
import { isVoid, sheetSla, taskMonth, turnaroundHours, type SheetTask } from "./ops-metrics";
import type { TaskStatus } from "./tasks";
import { REVIEW_RESPONSE_HOURS } from "./work-clock";

/** assigneeHours: working hours the assignee held the task (In Progress + Revisions); wall-clock turnaround if absent. */
export type ScoreTask = SheetTask & { assigneeId: string; revisionCount: number; assigneeHours?: number | null };
/** A review someone was asked for, by the month it was sent: answered within 8 working hours or not. Reviews still
 * waiting count only once they are past 8 working hours. */
export type ReviewItem = { month: string; inTime: boolean };

export type ScorePart = { key: "completion" | "onTime" | "firstPass" | "speed" | "workload" | "reviews"; name: string; basis: string; pts: number; max: number };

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
  // The design has three tiers; below 50 is "Needs improvement", not a Tier 4 (live test, Dec 2026).
  return NEEDS_IMPROVEMENT;
}
export const NEEDS_IMPROVEMENT = "Needs improvement";

export const TIER_NAME: Record<string, string> = { "Tier 1": "Top Performer", "Tier 2": "Strong", "Tier 3": "Developing" };
/** "Tier 1 · Top Performer", or "Needs improvement" (older snapshots stored that as "Tier 4"). */
export const tierLabel = (tier: string) => (tier in TIER_NAME ? `${tier} · ${TIER_NAME[tier]}` : NEEDS_IMPROVEMENT);
/** The tier on its own: older "Tier 4" snapshots read as "Needs improvement". */
export const tierShort = (tier: string) => (tier in TIER_NAME ? tier : NEEDS_IMPROVEMENT);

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
export function monthScore(tasks: ScoreTask[], month: string, now: Date, timeZone: string, activeNow?: number, reviews: ReviewItem[] = []): MonthScore | null {
  const due = tasks.filter((t) => !isVoid(t.status) && taskMonth(t, timeZone) === month);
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
  const hours = done.map((t) => (t.assigneeHours !== undefined ? t.assigneeHours : turnaroundHours(t))).filter((h): h is number => h != null);
  const asked = reviews.filter((r) => r.month === month);
  const inTime = asked.filter((r) => r.inTime).length;
  const avgHours = hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : null;
  // The live month counts what is on the person's desk today; a past month counts what is still open from it.
  const active = activeNow ?? due.filter((t) => ACTIVE_STATUSES.includes(t.status)).length;

  const completionRate = pct(done.length, due.length);
  const onTimeRate = pct(onTime, onTime + late);
  const firstPassRate = pct(firstPass, done.length);
  const parts: ScorePart[] = [
    { key: "completion", name: "Completion", basis: `${done.length} of ${plural(due.length, "task")} done`, pts: 0.32 * (completionRate ?? 0), max: 32 },
    {
      key: "onTime",
      name: "On-time delivery",
      basis: onTimeRate == null ? "Nothing handed in yet" : `${Math.round(onTimeRate)}% on time`,
      pts: 0.33 * (onTimeRate ?? 0),
      max: 33,
    },
    {
      key: "firstPass",
      name: "First-pass quality",
      basis: done.length ? `${firstPass} of ${done.length} with no revisions` : "Nothing approved yet",
      pts: 0.15 * (firstPassRate ?? 0),
      max: 15,
    },
    { key: "speed", name: "Speed", basis: avgHours == null ? "No approved work yet" : `${Math.round(avgHours)} working h average turnaround`, pts: speedPoints(avgHours), max: 8 },
    { key: "workload", name: "Workload", basis: plural(active, "active task"), pts: workloadPoints(active), max: 7 },
    {
      key: "reviews",
      name: "Review responsiveness",
      basis: asked.length ? `${inTime} of ${plural(asked.length, "review")} answered within ${REVIEW_RESPONSE_HOURS} working h` : "No reviews asked of you",
      pts: asked.length ? (5 * inTime) / asked.length : 5,
      max: 5,
    },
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
