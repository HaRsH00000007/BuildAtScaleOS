// Fair time tracking (UI handoff, Dec 2026): task time counts only inside working hours. Pure: callers pass a
// WorkCalendar built from Settings (standard hours, working days, holidays, custom hours) and approved leave.
//
//   · Standard hours are 10 AM to 6 PM, Monday to Saturday. Sundays and holidays never count. Saturdays are working days
//     unless a holiday falls on one.
//   · A person with custom hours counts only inside their own hours, for the dates those hours cover.
//   · Approved leave pauses that person's clock: a full day removes the day, a half day removes only the hours the
//     person picked (older half days removed the morning or the afternoon half of their hours).
//   · The task's status decides whose clock runs (clockHolder): the assignee's while it is In Progress or in Revisions,
//     the reviewer's while it is Under Review, nobody's while it waits on the client, is on hold or sits in the backlog.
import type { TaskStatus } from "./tasks";

export type DayHours = { start: number; end: number }; // minutes after midnight, org time zone
export type CustomHoursRule = { from: string; until: string | null } & DayHours; // YYYY-MM-DD, until inclusive
// HALF = half day off for the hours in `off`. AM (morning off) and PM (afternoon off) are older half days, kept so
// requests made before the change still read correctly.
export type LeaveHalf = "FULL" | "HALF" | "AM" | "PM";
export type LeaveSpan = { from: string; to: string; half: LeaveHalf; off?: DayHours };

/** A leave request row as a LeaveSpan: dates as YYYY-MM-DD, a half day's hours off from its start and end times. */
export function leaveSpanOf(r: { fromDate: Date; toDate: Date | null; half: LeaveHalf; startTime?: string | null; endTime?: string | null }): LeaveSpan {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const span: LeaveSpan = { from: day(r.fromDate), to: day(r.toDate ?? r.fromDate), half: r.half };
  if (r.half === "HALF" && r.startTime && r.endTime) span.off = { start: parseHm(r.startTime), end: parseHm(r.endTime) };
  return span;
}

export type WorkCalendar = {
  timeZone: string;
  workDays: number[]; // 0 = Sunday … 6 = Saturday
  standard: DayHours;
  holidays: Set<string>;
  custom: Map<string, CustomHoursRule[]>; // by user id
  leave: Map<string, LeaveSpan[]>; // approved time off, by user id
};

export const STANDARD_HOURS: DayHours = { start: 10 * 60, end: 18 * 60 };
export const STANDARD_WORK_DAYS = [1, 2, 3, 4, 5, 6];
/** Reviews answered within this many working hours count as on time (appraisal: review responsiveness). */
export const REVIEW_RESPONSE_HOURS = 8;

export function emptyCalendar(timeZone: string, over: Partial<WorkCalendar> = {}): WorkCalendar {
  return { timeZone, workDays: STANDARD_WORK_DAYS, standard: STANDARD_HOURS, holidays: new Set(), custom: new Map(), leave: new Map(), ...over };
}

/** "10:00" → 600. */
export function parseHm(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
/** 600 → "10:00". */
export const toHm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** 600 → "10 AM", 1110 → "6:30 PM". */
export function formatClock(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

const DAY_MS = 86_400_000;
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const dayOf = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);

/** Minutes the time zone is ahead of UTC at instant d. */
function zoneOffsetMinutes(d: Date, timeZone: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(d.getTime() / 60000) * 60000) / 60000;
}
/** Wall-clock minutes on a calendar day in the time zone, as an instant (ms). */
function wallMs(day: string, minutes: number, timeZone: string): number {
  const wall = Date.parse(`${day}T00:00:00Z`) + minutes * 60000;
  return wall - zoneOffsetMinutes(new Date(wall), timeZone) * 60000;
}

/** A day everyone's clock runs on: a working weekday that is not a holiday. */
export const isWorkingDay = (cal: WorkCalendar, day: string) => cal.workDays.includes(weekday(day)) && !cal.holidays.has(day);

/** The hours a person works on a day: their custom hours if a rule covers it (the latest start wins), else standard. */
export function hoursOn(cal: WorkCalendar, userId: string | null, day: string): DayHours {
  const rules = userId ? cal.custom.get(userId) : undefined;
  const rule = rules
    ?.filter((r) => r.from <= day && (!r.until || day <= r.until))
    .sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  return rule ? { start: rule.start, end: rule.end } : cal.standard;
}

/** Leave that covers a day, if any. */
export function leaveOn(cal: WorkCalendar, userId: string | null, day: string): LeaveSpan | undefined {
  return userId ? cal.leave.get(userId)?.find((l) => l.from <= day && day <= l.to) : undefined;
}

/** Hours that end before they start run overnight, e.g. 8 PM to 2 AM (live test, Dec 2026). */
export const isOvernight = (h: DayHours) => h.end < h.start;

/**
 * The stretches of a day a person's clock runs, in minutes after midnight. An overnight shift belongs to the day it
 * starts: it runs to midnight on that day and its tail (midnight to the end time) counts on the next calendar day.
 * Leave on the shift's day removes the whole shift.
 */
export function windowsOn(cal: WorkCalendar, userId: string | null, day: string): DayHours[] {
  const prev = addDays(day, -1);
  const ph = hoursOn(cal, userId, prev);
  const tail = isWorkingDay(cal, prev) && isOvernight(ph) && !leaveOn(cal, userId, prev) && ph.end > 0 ? [{ start: 0, end: ph.end }] : [];
  if (!isWorkingDay(cal, day)) return tail;
  const h = hoursOn(cal, userId, day);
  if (isOvernight(h)) return leaveOn(cal, userId, day) ? tail : [...tail, { start: h.start, end: 24 * 60 }];
  return [...tail, ...dayWindows(cal, userId, day, h)];
}

function dayWindows(cal: WorkCalendar, userId: string | null, day: string, h: DayHours): DayHours[] {
  if (h.end <= h.start) return [];
  const off = leaveOn(cal, userId, day);
  if (!off) return [h];
  // A leave of several days is always whole days; a half day applies only to a single-day leave.
  if (off.half === "FULL" || off.from !== off.to) return [];
  const mid = h.start + Math.round((h.end - h.start) / 2);
  if (off.half === "HALF") {
    // Only the hours picked are off; without them, the first half of the day.
    const o = off.off ?? { start: h.start, end: mid };
    return [
      { start: h.start, end: Math.min(h.end, o.start) },
      { start: Math.max(h.start, o.end), end: h.end },
    ].filter((w) => w.end > w.start);
  }
  return off.half === "AM" ? [{ start: mid, end: h.end }] : [{ start: h.start, end: mid }];
}

/**
 * A person's expected shift on a day, for attendance: from the first working minute to the last, in minutes after that
 * day's midnight (an overnight shift ends after 24 * 60). Null on days off: Sundays, holidays and full-day leave. A half
 * day off moves the start or the end to the hours they still work.
 */
export function shiftOn(cal: WorkCalendar, userId: string | null, day: string): DayHours | null {
  if (!isWorkingDay(cal, day)) return null;
  const h = hoursOn(cal, userId, day);
  if (isOvernight(h)) return leaveOn(cal, userId, day) ? null : { start: h.start, end: h.end + 24 * 60 };
  const w = dayWindows(cal, userId, day, h);
  return w.length ? { start: w[0]!.start, end: w[w.length - 1]!.end } : null;
}

/** Minutes after a day's midnight (org time zone) as an instant. Minutes past 24 * 60 land on the next day. */
export const wallTime = (day: string, minutes: number, timeZone: string) => new Date(wallMs(day, minutes, timeZone));

/** The calendar day (YYYY-MM-DD) an instant falls on in the time zone. */
export const calendarDay = (d: Date, timeZone: string) => dayOf(d, timeZone);

/** Working hours between two instants on a person's clock (null = the org's standard clock). */
export function workingHours(cal: WorkCalendar, userId: string | null, a: Date, b: Date): number {
  const from = a.getTime();
  const to = b.getTime();
  if (!(to > from)) return 0;
  let ms = 0;
  const last = dayOf(b, cal.timeZone);
  let day = addDays(dayOf(a, cal.timeZone), -1); // a day early: covers zones where the day boundary lags
  for (let guard = 0; day <= last && guard < 3700; guard++, day = addDays(day, 1)) {
    for (const w of windowsOn(cal, userId, day)) {
      const s = Math.max(from, wallMs(day, w.start, cal.timeZone));
      const e = Math.min(to, wallMs(day, w.end, cal.timeZone));
      if (e > s) ms += e - s;
    }
  }
  return ms / 3_600_000;
}

/** The instant a person's clock has run `hours` working hours after `from` (null = the org's standard clock). */
export function afterWorkingHours(cal: WorkCalendar, userId: string | null, from: Date, hours: number): Date {
  let left = hours * 3_600_000;
  const start = from.getTime();
  let day = addDays(dayOf(from, cal.timeZone), -1);
  for (let guard = 0; guard < 3700; guard++, day = addDays(day, 1)) {
    for (const w of windowsOn(cal, userId, day)) {
      const s = Math.max(start, wallMs(day, w.start, cal.timeZone));
      const e = wallMs(day, w.end, cal.timeZone);
      if (e <= s) continue;
      if (e - s >= left) return new Date(s + left);
      left -= e - s;
    }
  }
  return new Date(start + hours * 3_600_000);
}

/** Working days from `from` to `to` inclusive (the org's days: no Sundays, no holidays). */
export function countWorkingDays(cal: WorkCalendar, from: string, to: string): number {
  let n = 0;
  for (let d = from, guard = 0; d <= to && guard < 3700; d = addDays(d, 1), guard++) if (isWorkingDay(cal, d)) n++;
  return n;
}

/** Leave length in working days: half a day for a single-day half (whatever hours were picked), else the working days it covers. */
export function leaveDays(cal: WorkCalendar, l: LeaveSpan): number {
  if (l.from === l.to && l.half !== "FULL") return isWorkingDay(cal, l.from) ? 0.5 : 0;
  return countWorkingDays(cal, l.from, l.to);
}

/** The working day `n` working days after `day` (n rounded up). Used to move a due date past a leave. */
export function addWorkingDays(cal: WorkCalendar, day: string, n: number): string {
  let d = day;
  for (let left = Math.ceil(n), guard = 0; left > 0 && guard < 3700; guard++) {
    d = addDays(d, 1);
    if (isWorkingDay(cal, d)) left--;
  }
  return d;
}

/** Whose clock a status runs on. */
export function clockHolder(status: TaskStatus | null | undefined): "assignee" | "reviewer" | null {
  if (status === "IN_PROGRESS" || status === "REJECTED") return "assignee";
  if (status === "PENDING_APPROVAL") return "reviewer";
  return null;
}

/** "4.5 working h"; under an hour → minutes. */
export function formatWorkHours(h: number | null | undefined): string {
  if (h == null) return "—";
  if (h > 0 && h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  return `${h.toFixed(1)}h`;
}

export type ClockPeople = { assigneeId: string; reviewerId: string | null; assignedById: string };
/** The reviewer whose clock runs while a task is Under Review: its reviewer, else whoever assigned it. */
export const reviewerOf = (t: ClockPeople) => t.reviewerId ?? t.assignedById;

/** A Span for ops-metrics: each stretch counts in working hours on the clock of whoever holds the task in that status.
 * Stretches nobody holds (backlog, on hold, client review) are measured on the org's standard clock. */
export function taskSpan(cal: WorkCalendar, t: ClockPeople) {
  return (status: TaskStatus, a: Date, b: Date) => {
    const who = clockHolder(status);
    return workingHours(cal, who === "assignee" ? t.assigneeId : who === "reviewer" ? reviewerOf(t) : null, a, b);
  };
}

/** Working hours each side has held a task: the assignee (In Progress, Revisions) and the reviewer (Under Review). */
export function heldHours(stages: { status: TaskStatus; hours: number }[]): { assignee: number; reviewer: number } {
  let assignee = 0;
  let reviewer = 0;
  for (const s of stages) {
    const who = clockHolder(s.status);
    if (who === "assignee") assignee += s.hours;
    if (who === "reviewer") reviewer += s.hours;
  }
  return { assignee, reviewer };
}
