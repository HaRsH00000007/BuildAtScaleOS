import "server-only";
import { cache } from "react";
import { db } from "./db";
import { dateDay } from "./ops-metrics";
import { getOrgSettings, TIME_ZONE } from "./org";
import { parseHm, STANDARD_HOURS, STANDARD_WORK_DAYS, type CustomHoursRule, type LeaveSpan, type WorkCalendar } from "./work-clock";

// Builds the working-hours calendar (work-clock.ts) from Settings, holidays, custom hours and approved time off.
// Cached per request: pages call it freely.

export const loadWorkCalendar = cache(async (): Promise<WorkCalendar> => {
  const [org, holidays, custom, leave] = await Promise.all([
    getOrgSettings(),
    db.holiday.findMany({ select: { date: true } }),
    db.customHours.findMany({ select: { userId: true, startTime: true, endTime: true, fromDate: true, untilDate: true } }),
    db.leaveRequest.findMany({ where: { kind: "TIME_OFF", status: "APPROVED" }, select: { userId: true, fromDate: true, toDate: true, half: true } }),
  ]);
  const start = parseHm(org.dayStart);
  const end = parseHm(org.dayEnd);
  const customMap = new Map<string, CustomHoursRule[]>();
  for (const c of custom) {
    const rule = { from: dateDay(c.fromDate), until: c.untilDate ? dateDay(c.untilDate) : null, start: parseHm(c.startTime), end: parseHm(c.endTime) };
    customMap.set(c.userId, [...(customMap.get(c.userId) ?? []), rule]);
  }
  const leaveMap = new Map<string, LeaveSpan[]>();
  for (const l of leave) {
    const span = { from: dateDay(l.fromDate), to: dateDay(l.toDate ?? l.fromDate), half: l.half };
    leaveMap.set(l.userId, [...(leaveMap.get(l.userId) ?? []), span]);
  }
  return {
    timeZone: TIME_ZONE,
    workDays: org.workDays.length ? org.workDays : STANDARD_WORK_DAYS,
    standard: end > start ? { start, end } : STANDARD_HOURS,
    holidays: new Set(holidays.map((h) => dateDay(h.date))),
    custom: customMap,
    leave: leaveMap,
  };
});
