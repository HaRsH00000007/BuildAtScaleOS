// Weekly client report (UI handoff: Report.html and Clients › Reports to approve). Pure: callers pass the client's
// tasks, the draft's choices and "now".
//
// The week runs Sunday to Saturday. A week's draft is ready on Friday at 6 PM IST and goes out on Saturday at 10:00 IST
// once approved; until Friday evening the screens show last week's report. Three parts, as in the handoff:
// 1 · Review: done this week, 2 · Preview: coming up, 3 · Action: what we need from the client.
import { dateDay, isVoid, dayIn, sheetSla, taskMonth, type SheetTask } from "./ops-metrics";
import type { TaskStatus } from "./tasks";

export type ReportTask = SheetTask & {
  id: string;
  title: string;
  status: TaskStatus;
  revisionCount: number;
  hideFromClientReport: boolean;
  blockerName: string | null;
  clientAction: string | null;
};

export type ReportLine = { id: string; title: string; meta: string };
export type ReportContent = {
  client: string;
  week: string; // "8 to 14 Nov"
  summary: string;
  delivered: string; // "8 / 11"
  deliveredDone: number;
  deliveredTotal: number;
  onTime: number | null; // %
  wip: number;
  needs: number;
  done: ReportLine[];
  next: ReportLine[];
  actions: string[];
  recipients: { name: string; channels: string }[];
  whatsapp: string;
};

export const DRAFT_DAY = 5; // Friday
export const DRAFT_HOUR = 18;
export const SEND_LABEL = "Sat 10:00 IST";
const UPCOMING_DAYS = 14;
const WIP: TaskStatus[] = ["IN_PROGRESS", "REJECTED", "PENDING_APPROVAL", "CLIENT_REVIEW"];

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const hourIn = (d: Date, timeZone: string) => Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(d));
const short = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Sunday (YYYY-MM-DD) of the week whose report is current: this week from Friday 6 PM, otherwise last week. */
export function reportWeekStart(now: Date, timeZone: string): string {
  const today = dayIn(now, timeZone);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const sunday = addDays(today, -dow);
  const ready = dow > DRAFT_DAY || (dow === DRAFT_DAY && hourIn(now, timeZone) >= DRAFT_HOUR);
  return ready ? sunday : addDays(sunday, -7);
}

/** "8 to 14 Nov", or "29 Nov to 5 Dec" across a month end. */
export function weekLabel(weekStart: string): string {
  const end = addDays(weekStart, 6);
  const [a, b] = [short(weekStart), short(end)];
  return a.split(" ")[1] === b.split(" ")[1] ? `${a.split(" ")[0]} to ${b}` : `${a} to ${b}`;
}

/** The Friday 6 PM the draft was ready, as "13 Nov 2026, 6:00 PM" (the one date format). */
export function draftedLabel(weekStart: string): string {
  const fri = addDays(weekStart, DRAFT_DAY);
  return `${short(fri)} ${fri.slice(0, 4)}, 6:00 PM`;
}

/** Tasks the report shows: not hidden from client reports (unless added back) and not left out. */
export function visible(t: Pick<ReportTask, "id" | "hideFromClientReport">, choice: { excludedTaskIds: string[]; includedTaskIds: string[] }) {
  if (choice.excludedTaskIds.includes(t.id)) return false;
  return !t.hideFromClientReport || choice.includedTaskIds.includes(t.id);
}

/** Work approved during the week (by its completion day in the org's time zone). */
export function doneInWeek(tasks: ReportTask[], weekStart: string, timeZone: string): ReportTask[] {
  const end = addDays(weekStart, 6);
  return tasks
    .filter((t) => t.status === "COMPLETED" && t.completedDate && dayIn(t.completedDate, timeZone) >= weekStart && dayIn(t.completedDate, timeZone) <= end)
    .sort((a, b) => b.completedDate!.getTime() - a.completedDate!.getTime());
}

function doneMeta(t: ReportTask, now: Date, timeZone: string): string {
  const day = short(dayIn(t.completedDate!, timeZone));
  if (t.revisionCount > 0) return `${day} · ${plural(t.revisionCount, "revision")}`;
  const sla = sheetSla(t, now, timeZone);
  if (sla === "LATE" && t.deadline) {
    const late = Math.round((Date.parse(`${dayIn(t.completedDate!, timeZone)}T00:00:00Z`) - Date.parse(`${dateDay(t.deadline)}T00:00:00Z`)) / 86_400_000);
    return `${day} · ${late > 0 ? `${plural(late, "day")} late` : "late"}`;
  }
  return `${day} · on time`;
}

/** What the client needs to do: the client action on blocked work, or work blocked on the client. */
export function clientActions(tasks: ReportTask[]): string[] {
  return tasks
    .filter((t) => t.status === "ON_HOLD" && (t.clientAction || /client/i.test(t.blockerName ?? "")))
    .map((t) => (t.clientAction ? t.clientAction.trim().replace(/\.?$/, ".") : `${t.title}: waiting on your input.`));
}

export function buildReport(input: {
  client: string;
  tasks: ReportTask[];
  weekStart: string;
  now: Date;
  timeZone: string;
  choice: { excludedTaskIds: string[]; includedTaskIds: string[]; summary: string | null };
  contacts: { name: string; email: string | null; whatsapp: string | null }[];
  byEmail: boolean;
  byWhatsapp: boolean;
}): ReportContent {
  const { tasks, weekStart, now, timeZone, choice } = input;
  const end = addDays(weekStart, 6);
  const today = dayIn(now, timeZone);
  const shown = tasks.filter((t) => !isVoid(t.status) && visible(t, choice));
  const done = doneInWeek(shown, weekStart, timeZone).map((t) => ({ id: t.id, title: t.title, meta: doneMeta(t, now, timeZone) }));
  const next = shown
    .filter((t) => t.status !== "COMPLETED" && t.deadline && dateDay(t.deadline) <= addDays(end, UPCOMING_DAYS))
    .sort((a, b) => a.deadline!.getTime() - b.deadline!.getTime())
    .slice(0, 5)
    // Past their date: shown as overdue, not as coming up (live test, Dec 2026).
    .map((t) => ({ id: t.id, title: t.title, meta: dateDay(t.deadline!) < today ? `overdue, was due ${short(dateDay(t.deadline!))}` : `due ${short(dateDay(t.deadline!))}` }));
  const actions = clientActions(shown);

  // Delivered and on time: the month the week ends in, counted the same way as the pipeline.
  const month = end.slice(0, 7);
  const inMonth = shown.filter((t) => taskMonth(t, timeZone) === month);
  const delivered = inMonth.filter((t) => t.status === "COMPLETED").length;
  let on = 0;
  let late = 0;
  for (const t of inMonth) {
    const s = sheetSla(t, now, timeZone);
    if (s === "ON_TIME") on++;
    if (s === "LATE") late++;
  }
  const onTime = on + late ? Math.round((on / (on + late)) * 100) : null;
  const wip = shown.filter((t) => WIP.includes(t.status)).length;

  const first = input.contacts[0]?.name.split(/\s+/)[0];
  const list = (items: { title: string }[]) => {
    const names = items.map((i) => i.title);
    return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  };
  const drafted = [
    first ? `Hi ${first},` : "Hi,",
    done.length ? `this week we delivered ${list(done.slice(0, 3))}.` : "no deliveries landed this week; here is where things stand.",
    next.length ? `Next up: ${list(next.slice(0, 2))}.` : "",
    actions.length ? `We need ${actions.length === 1 ? "one thing" : `${actions.length} things`} from you, listed below.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const summary = choice.summary?.trim() || drafted;

  const recipients = input.contacts.map((c) => {
    const ch = [input.byEmail && c.email ? "email" : null, input.byWhatsapp && c.whatsapp ? "WhatsApp" : null].filter(Boolean).join(" + ");
    return { name: c.name, channels: ch || "no email or WhatsApp on file" };
  });
  const titles = (items: ReportLine[], withMeta: boolean) => items.map((i) => (withMeta ? `${i.title} (${i.meta.replace(/^due /, "")})` : i.title)).join(", ");
  const whatsapp = [
    `*${input.client} · week of ${weekLabel(weekStart)}*`,
    `Delivered ${delivered} of ${inMonth.length}${onTime == null ? "" : ` · ${onTime}% on time`}`,
    "",
    done.length ? `*Done:* ${titles(done, false)}` : "*Done:* nothing new this week",
    next.length ? `*Next:* ${titles(next, true)}` : null,
    actions.length ? `*Need from you:* ${actions.join(" ")}` : null,
  ]
    .filter((l) => l !== null)
    .join("\n");

  return {
    client: input.client,
    week: weekLabel(weekStart),
    summary,
    delivered: `${delivered} / ${inMonth.length}`,
    deliveredDone: delivered,
    deliveredTotal: inMonth.length,
    onTime,
    wip,
    needs: actions.length,
    done,
    next,
    actions,
    recipients,
    whatsapp,
  };
}

/** Plain-text email body, for copying until email sending is connected. */
export function emailText(r: ReportContent): string {
  return [
    "Your week with Buildatscale",
    "",
    r.summary,
    "",
    `Delivered ${r.delivered} · On time ${r.onTime == null ? "—" : `${r.onTime}%`} · In progress ${r.wip} · Needs you ${r.needs}`,
    "",
    "1 · Review: done this week",
    ...(r.done.length ? r.done.map((d) => `- ${d.title} (${d.meta})`) : ["- Nothing new this week"]),
    "",
    "2 · Preview: coming up",
    ...(r.next.length ? r.next.map((d) => `- ${d.title} (${d.meta})`) : ["- Nothing scheduled yet"]),
    "",
    "3 · Action: what we need from you",
    ...(r.actions.length ? r.actions.map((a) => `- ${a}`) : ["- Nothing this week"]),
  ].join("\n");
}

export const REPORT_STATUS_LABEL = {
  DRAFT: "Waiting for approval",
  SCHEDULED: `Approved · goes out ${SEND_LABEL}`,
  SEND_NOW: "Approved · send now",
  SENT: "Sent",
} as const;
