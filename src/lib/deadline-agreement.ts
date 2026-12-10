import { dateDay, dueAt, sheetInstant } from "./ops-metrics";
import type { TaskStatus } from "./tasks";
import { afterWorkingHours, type WorkCalendar } from "./work-clock";

// Deadline agreement (live test report, Dec 2026). Pure rules; the database side is in deadline-workflow.ts.
//
//   · A task someone else assigns asks the assignee once: "Can you deliver by …?" Yes, or Propose another date with a
//     reason. Answering doesn't start the task. Pressing Start, or no answer within one working day, counts as yes.
//   · A later date waits for the creator, who answers once: Accept or Keep, with an optional note, no counter-offers.
//     No answer within one working day accepts it. An earlier date is accepted straight away.
//   · Once work has started the assignee can Ask for more time (reason required) while the deadline hasn't passed and
//     nothing else is waiting. The creator decides once, as above.
//   · Every later date asked for counts as an extension request: shown on the task and on Performance, not scored.
//   · Scores use the deadline on the task, which is always the agreed one.

/** One working day, on the clock of whoever has to answer. */
export const ANSWER_HOURS = 8;
export const DEFAULT_DUE_TIME = "18:00";

export type AgreementTask = {
  status: TaskStatus;
  deadline: Date | null;
  deadlineTime: string | null;
  dateAskedAt: Date | null;
  dateAgreedAt: Date | null;
  proposedDeadline: Date | null;
  proposedTime: string | null;
  proposedAt: Date | null;
};

export type DateState = "ask" | "requested" | "settled";

/** ask = waiting for the assignee's Yes or another date; requested = a later date waits for the creator. */
export function dateState(t: Pick<AgreementTask, "dateAskedAt" | "dateAgreedAt" | "proposedAt">): DateState {
  if (t.proposedAt) return "requested";
  if (t.dateAskedAt && !t.dateAgreedAt) return "ask";
  return "settled";
}

/** Statuses in which the assignee is still working toward the deadline. */
const WORKING: TaskStatus[] = ["PIPELINE", "IN_PROGRESS", "REJECTED"];

/** The question is only asked when someone else assigned the task. */
export const needsAsk = (t: { assigneeId: string; assignedById: string }) => t.assigneeId !== t.assignedById;

/** When an unanswered question or request settles by itself. */
export const answerBy = (cal: WorkCalendar, answererId: string | null, since: Date) => afterWorkingHours(cal, answererId, since, ANSWER_HOURS);

/** Ask for more time: after the first answer, while work is open, before the deadline, with nothing waiting. */
export function canAskMoreTime(t: AgreementTask, now: Date, timeZone: string): boolean {
  if (!WORKING.includes(t.status) || dateState(t) !== "settled") return false;
  const due = dueAt(t, timeZone);
  return !!due && now < due;
}

export type DateInput = { day: string; time: string; reason: string };
export type Judged = { error: string } | { kind: "same" | "earlier" | "later"; deadline: Date; time: string; due: Date };

/**
 * Checks a date the assignee proposes (or asks for as more time) against the current deadline. Later dates need a
 * reason; more time must be later than now's deadline; nothing can be in the past.
 */
export function judgeDate(t: Pick<AgreementTask, "deadline" | "deadlineTime">, input: DateInput, more: boolean, now: Date, timeZone: string, creator: string): Judged {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day) || !/^\d{2}:\d{2}$/.test(input.time)) return { error: "Pick a date and a time." };
  const deadline = new Date(`${input.day}T00:00:00Z`);
  const due = sheetInstant(deadline, input.time, timeZone)!;
  if (due <= now) return { error: "Pick today or a later date, and a time that hasn't passed." };
  const current = dueAt(t, timeZone);
  const kind = !current || due > current ? "later" : due < current ? "earlier" : "same";
  if (more && kind !== "later") return { error: `Pick a date after the current deadline, ${formatDue(t.deadline, t.deadlineTime)}.` };
  if (kind === "later" && !input.reason.trim()) return { error: `Add a reason, so ${creator} knows why.` };
  return { kind, deadline, time: input.time, due };
}

/** "Fri 20 Nov, 6:00 PM" (no time: just the day). */
export function formatDue(date: Date | null | undefined, time: string | null | undefined): string {
  if (!date) return "no due date";
  // "8 Dec 2026, 6:30 PM": the one date format (live test, Dec 2026).
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return time ? `${day}, ${clock(time)}` : day;
}

/** "18:00" → "6:00 PM". */
export function clock(hm: string): string {
  const [h, m] = hm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "20 Nov". */
export const shortDue = (date: Date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The day input value for a stored calendar date. */
export const dayValue = (d: Date | null | undefined) => (d ? dateDay(d) : "");

/** Activity and Inbox wording for DEADLINE events, by action. */
export const DEADLINE_TEXT: Record<string, string> = {
  confirm: "confirmed the deadline",
  confirm_start: "confirmed the deadline by pressing Start",
  auto_confirm: "didn't answer within a working day, so the deadline counts as confirmed",
  propose: "proposed another date",
  more_time: "asked for more time",
  earlier: "moved the deadline earlier (accepted straight away)",
  accept: "accepted the new date",
  keep: "kept the deadline",
  auto_accept: "didn't answer within a working day, so the new date was accepted",
  change: "changed the deadline",
};

/** Who an event is news for: the creator hears the assignee's answers, the assignee hears the creator's. */
export const DEADLINE_FOR_CREATOR = ["confirm", "confirm_start", "auto_confirm", "propose", "more_time", "earlier"];

/** An instant as "Fri 20 Nov, 6:00 PM" in the org's time zone. */
export function formatInstant(d: Date, timeZone: string): string {
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return formatDue(new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone }).format(d)}T00:00:00Z`), hm);
}
