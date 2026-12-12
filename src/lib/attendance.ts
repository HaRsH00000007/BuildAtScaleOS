// Attendance (team request, Dec 2026): everyone clocks in when their working day starts and clocks out when it ends.
// The expected day comes from the same work clock as task time (work-clock.ts): standard or custom hours, holidays,
// approved leave (a half day moves the start or the end) and overnight shifts. Pure: callers pass the calendar,
// the person's sessions and "now".
import { addDays, calendarDay, formatClock, shiftOn, wallTime, type WorkCalendar } from "./work-clock";

/** Attendance went live on this day: earlier days are never counted as missed. */
export const ATTENDANCE_START = "2026-12-11";
/** Minutes of slack before a start counts as late, or a finish as early. */
export const GRACE_MINUTES = 10;
/** The clock-in reminder shows from this many minutes before the day starts. */
export const REMIND_BEFORE_MINUTES = 30;
/** A session still open this long after the shift's end is closed at the shift's end (forgotten clock-out). */
export const AUTO_CLOSE_AFTER_MINUTES = 4 * 60;

export type Shift = { day: string; start: Date; end: Date; startMin: number; endMin: number };
export type Session = { inAt: Date; outAt: Date | null; autoClosed?: boolean };

export function shiftFor(cal: WorkCalendar, userId: string, day: string): Shift | null {
  const s = shiftOn(cal, userId, day);
  return s ? { day, start: wallTime(day, s.start, cal.timeZone), end: wallTime(day, s.end, cal.timeZone), startMin: s.start, endMin: s.end } : null;
}

/**
 * The day a clock-in or clock-out at `now` belongs to: yesterday while yesterday's overnight shift is still running
 * (or just finished), otherwise today.
 */
export function attendanceDay(cal: WorkCalendar, userId: string, now: Date): string {
  const today = calendarDay(now, cal.timeZone);
  const prev = shiftFor(cal, userId, addDays(today, -1));
  if (prev && prev.endMin > 24 * 60 && now.getTime() <= prev.end.getTime() + AUTO_CLOSE_AFTER_MINUTES * 60_000) return prev.day;
  return today;
}

export type DayState = "off" | "not_in" | "in" | "out";

export type DaySummary = {
  day: string;
  shift: Shift | null;
  state: DayState;
  firstIn: Date | null;
  lastOut: Date | null;
  workedMinutes: number;
  lateMinutes: number; // after the grace period; 0 when on time
  earlyMinutes: number; // left this many minutes before the end; 0 when not
  missed: boolean; // a working day that has ended with no clock-in
  autoClosed: boolean;
  sessions: Session[]; // every clock-in of the day, oldest first
};

/**
 * One person's day: what was expected and what happened. Sessions are that day's, in any order. Days before
 * `trackFrom` (attendance going live, or the person joining) are never missed. Leaving early only counts once the
 * working day is over: a clock-out at 2 PM may just be a break.
 */
export function summarizeDay(day: string, shift: Shift | null, sessions: Session[], now: Date, trackFrom = ATTENDANCE_START): DaySummary {
  const list = [...sessions].sort((a, b) => a.inAt.getTime() - b.inAt.getTime());
  const open = list.find((s) => !s.outAt);
  const firstIn = list[0]?.inAt ?? null;
  const closed = list.filter((s) => s.outAt);
  const lastOut = open ? null : (closed.length ? closed.reduce((m, s) => (s.outAt! > m ? s.outAt! : m), closed[0]!.outAt!) : null);
  const workedMinutes = Math.round(list.reduce((sum, s) => sum + Math.max(0, (s.outAt ?? now).getTime() - s.inAt.getTime()), 0) / 60_000);
  const mins = (ms: number) => Math.max(0, Math.round(ms / 60_000));
  const late = shift && firstIn ? mins(firstIn.getTime() - shift.start.getTime()) : 0;
  const early = shift && lastOut && now.getTime() >= shift.end.getTime() ? mins(shift.end.getTime() - lastOut.getTime()) : 0;
  return {
    day,
    shift,
    state: open ? "in" : list.length ? "out" : shift ? "not_in" : "off",
    firstIn,
    lastOut,
    workedMinutes,
    lateMinutes: late > GRACE_MINUTES ? late : 0,
    earlyMinutes: early > GRACE_MINUTES ? early : 0,
    missed: !!shift && list.length === 0 && now.getTime() > shift.end.getTime() && day >= trackFrom,
    autoClosed: list.some((s) => s.autoClosed),
    sessions: list,
  };
}

/** Whether to ask the person to clock in now: a working day, not clocked in, from just before the start to the end. */
export function shouldRemind(s: DaySummary, now: Date): boolean {
  if (s.state !== "not_in" || !s.shift) return false;
  return now.getTime() >= s.shift.start.getTime() - REMIND_BEFORE_MINUTES * 60_000 && now.getTime() < s.shift.end.getTime();
}

/** Where a forgotten open session is closed: the shift's end, once that is AUTO_CLOSE_AFTER_MINUTES past; else null. */
export function autoCloseAt(session: Session, shift: Shift | null, now: Date): Date | null {
  if (session.outAt) return null;
  // No shift that day (an extra day): close it 12 hours after clocking in.
  const end = shift ? shift.end : new Date(session.inAt.getTime() + 12 * 60 * 60_000);
  if (now.getTime() < end.getTime() + (shift ? AUTO_CLOSE_AFTER_MINUTES * 60_000 : 0)) return null;
  return end.getTime() > session.inAt.getTime() ? end : session.inAt;
}

/** "10:00 AM to 6:00 PM", "8:00 PM to 2:00 AM (next day)". */
export function shiftLabel(shift: Shift): string {
  const next = shift.endMin > 24 * 60;
  return `${formatClock(shift.startMin)} to ${formatClock(shift.endMin % (24 * 60))}${next ? " (next day)" : ""}`;
}

/** 472 → "7h 52m". */
export const minutesLabel = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
