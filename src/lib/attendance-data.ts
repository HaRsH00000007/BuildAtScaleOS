import "server-only";
import { db } from "./db";
import { attendanceDay, autoCloseAt, shiftFor, summarizeDay, type DaySummary } from "./attendance";
import { addDays, type WorkCalendar } from "./work-clock";

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Forgotten clock-outs: open sessions whose working day ended AUTO_CLOSE_AFTER_MINUTES ago are closed at the end of
 * that day and marked. Runs on page loads (there is no scheduler), like settleDeadlines.
 */
export async function closeForgottenSessions(cal: WorkCalendar, now = new Date()): Promise<void> {
  const open = await db.attendanceSession.findMany({ where: { outAt: null }, select: { id: true, userId: true, day: true, inAt: true } });
  for (const s of open) {
    const at = autoCloseAt({ inAt: s.inAt, outAt: null }, shiftFor(cal, s.userId, dayKey(s.day)), now);
    if (at) await db.attendanceSession.updateMany({ where: { id: s.id, outAt: null }, data: { outAt: at, autoClosed: true } });
  }
}

/** A person's current attendance day: the shift it belongs to and what they've done so far. */
export async function todayFor(cal: WorkCalendar, userId: string, now = new Date()): Promise<DaySummary> {
  const day = attendanceDay(cal, userId, now);
  const sessions = await db.attendanceSession.findMany({ where: { userId, day: asDate(day) }, select: { inAt: true, outAt: true, autoClosed: true } });
  return summarizeDay(day, shiftFor(cal, userId, day), sessions, now);
}

/** Each day from `from` to `to` (inclusive) for the people given, oldest first. */
export async function attendanceRange(cal: WorkCalendar, userIds: string[], from: string, to: string, now = new Date()) {
  const rows = await db.attendanceSession.findMany({
    where: { userId: { in: userIds }, day: { gte: asDate(from), lte: asDate(to) } },
    select: { userId: true, day: true, inAt: true, outAt: true, autoClosed: true },
  });
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return userIds.map((userId) => ({
    userId,
    days: days.map((day) =>
      summarizeDay(
        day,
        shiftFor(cal, userId, day),
        rows.filter((r) => r.userId === userId && dayKey(r.day) === day),
        now,
      ),
    ),
  }));
}

/** Clock in: a new session on the current attendance day, unless one is already open. */
export async function clockIn(cal: WorkCalendar, userId: string, now = new Date()): Promise<void> {
  await db.$transaction(async (tx) => {
    if (await tx.attendanceSession.findFirst({ where: { userId, outAt: null }, select: { id: true } })) return;
    await tx.attendanceSession.create({ data: { userId, day: asDate(attendanceDay(cal, userId, now)), inAt: now } });
  });
}

/** Clock out: closes the open session, if any. */
export async function clockOut(userId: string, now = new Date()): Promise<void> {
  await db.attendanceSession.updateMany({ where: { userId, outAt: null }, data: { outAt: now } });
}
