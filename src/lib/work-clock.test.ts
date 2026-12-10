import { describe, expect, it } from "vitest";
import { stageDurations, totalReviewWaitHours } from "./ops-metrics";
import { addWorkingDays, clockHolder, countWorkingDays, emptyCalendar, heldHours, leaveDays, leaveSpanOf, taskSpan, workingHours } from "./work-clock";

const TZ = "Asia/Kolkata";
// IST is UTC+5:30, so 10:00 IST = 04:30Z and 18:00 IST = 12:30Z.
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:30`);

describe("workingHours", () => {
  const cal = emptyCalendar(TZ);

  it("counts only 10 AM to 6 PM", () => {
    expect(workingHours(cal, null, ist("2026-12-01", "08:00"), ist("2026-12-01", "21:00"))).toBe(8);
    expect(workingHours(cal, null, ist("2026-12-01", "17:00"), ist("2026-12-02", "11:00"))).toBe(2);
  });

  it("skips Sundays but counts Saturdays", () => {
    // Sat 5 Dec 2026 to Mon 7 Dec: Saturday 8 h + Monday 10–12 = 10 h; Sunday is skipped.
    expect(workingHours(cal, null, ist("2026-12-05", "10:00"), ist("2026-12-07", "12:00"))).toBe(10);
  });

  it("late-night work never counts", () => {
    expect(workingHours(cal, null, ist("2026-12-01", "22:00"), ist("2026-12-02", "02:00"))).toBe(0);
  });

  it("skips holidays, even on a Saturday", () => {
    const h = emptyCalendar(TZ, { holidays: new Set(["2026-12-05"]) });
    expect(workingHours(h, null, ist("2026-12-05", "09:00"), ist("2026-12-05", "20:00"))).toBe(0);
  });

  it("uses a person's custom hours for the dates they cover", () => {
    const c = emptyCalendar(TZ, { custom: new Map([["u1", [{ from: "2026-12-01", until: "2026-12-01", start: 12 * 60, end: 20 * 60 }]]]) });
    expect(workingHours(c, "u1", ist("2026-12-01", "09:00"), ist("2026-12-01", "13:00"))).toBe(1);
    // The day after the end date they are back on standard hours.
    expect(workingHours(c, "u1", ist("2026-12-02", "09:00"), ist("2026-12-02", "13:00"))).toBe(3);
  });

  it("pauses on approved leave; a half day removes half the hours", () => {
    const l = emptyCalendar(TZ, {
      leave: new Map([
        [
          "u1",
          [
            { from: "2026-12-01", to: "2026-12-01", half: "FULL" },
            { from: "2026-12-02", to: "2026-12-02", half: "AM" },
            { from: "2026-12-03", to: "2026-12-03", half: "PM" },
          ],
        ],
      ]),
    });
    expect(workingHours(l, "u1", ist("2026-12-01", "00:00"), ist("2026-12-01", "23:00"))).toBe(0);
    expect(workingHours(l, "u1", ist("2026-12-02", "00:00"), ist("2026-12-02", "23:00"))).toBe(4); // afternoon only
    expect(workingHours(l, "u1", ist("2026-12-03", "10:00"), ist("2026-12-03", "12:00"))).toBe(2); // morning counts
    expect(workingHours(l, "u1", ist("2026-12-03", "15:00"), ist("2026-12-03", "17:00"))).toBe(0);
    expect(workingHours(l, "u2", ist("2026-12-01", "00:00"), ist("2026-12-01", "23:00"))).toBe(8); // others unaffected
  });

  it("a half day pauses only the hours picked", () => {
    const off = (start: string, end: string) => ({ start: Number(start.slice(0, 2)) * 60 + Number(start.slice(3)), end: Number(end.slice(0, 2)) * 60 + Number(end.slice(3)) });
    const l = emptyCalendar(TZ, {
      leave: new Map([
        [
          "u1",
          [
            { from: "2026-12-01", to: "2026-12-01", half: "HALF", off: off("12:00", "15:30") },
            { from: "2026-12-02", to: "2026-12-02", half: "HALF", off: off("10:00", "14:00") },
          ],
        ],
      ]),
    });
    // 1 Dec: 10–12 and 15:30–18 count, 4.5 h; the 3.5 h picked are off.
    expect(workingHours(l, "u1", ist("2026-12-01", "00:00"), ist("2026-12-01", "23:00"))).toBe(4.5);
    expect(workingHours(l, "u1", ist("2026-12-01", "12:00"), ist("2026-12-01", "15:30"))).toBe(0);
    // 2 Dec: off from the start of the day, back at 2 PM.
    expect(workingHours(l, "u1", ist("2026-12-02", "00:00"), ist("2026-12-02", "23:00"))).toBe(4);
    expect(leaveDays(l, { from: "2026-12-01", to: "2026-12-01", half: "HALF", off: off("12:00", "15:30") })).toBe(0.5);
  });

  it("reads a half day's hours from a leave request row", () => {
    const row = { fromDate: new Date("2026-12-01T00:00:00Z"), toDate: new Date("2026-12-01T00:00:00Z"), half: "HALF" as const, startTime: "11:00", endTime: "15:00" };
    expect(leaveSpanOf(row)).toEqual({ from: "2026-12-01", to: "2026-12-01", half: "HALF", off: { start: 660, end: 900 } });
    expect(leaveSpanOf({ ...row, half: "FULL" })).toEqual({ from: "2026-12-01", to: "2026-12-01", half: "FULL" });
  });
});

describe("working days", () => {
  const cal = emptyCalendar(TZ, { holidays: new Set(["2026-12-25"]) });
  it("counts and adds working days past Sundays and holidays", () => {
    expect(countWorkingDays(cal, "2026-12-05", "2026-12-07")).toBe(2); // Sat, Mon
    expect(addWorkingDays(cal, "2026-12-24", 1)).toBe("2026-12-26"); // skips Christmas
    expect(addWorkingDays(cal, "2026-12-26", 1)).toBe("2026-12-28"); // skips Sunday
    expect(leaveDays(cal, { from: "2026-11-30", to: "2026-11-30", half: "PM" })).toBe(0.5);
    expect(leaveDays(cal, { from: "2026-11-19", to: "2026-11-21", half: "FULL" })).toBe(3);
  });
});

describe("whose clock runs", () => {
  it("follows the status", () => {
    expect(clockHolder("IN_PROGRESS")).toBe("assignee");
    expect(clockHolder("REJECTED")).toBe("assignee");
    expect(clockHolder("PENDING_APPROVAL")).toBe("reviewer");
    expect(clockHolder("CLIENT_REVIEW")).toBeNull();
    expect(clockHolder("ON_HOLD")).toBeNull();
  });

  it("puts review time on the reviewer, not the assignee", () => {
    // The reviewer is on leave on 2 Dec, so the review wait that day counts for nobody.
    const cal = emptyCalendar(TZ, { leave: new Map([["rev", [{ from: "2026-12-02", to: "2026-12-02", half: "FULL" }]]]) });
    const t = { assigneeId: "a", reviewerId: "rev", assignedById: "boss", assignedDate: ist("2026-12-01", "10:00"), status: "COMPLETED" as const };
    const events = [
      { createdAt: ist("2026-12-01", "10:00"), fromStatus: "PIPELINE" as const, toStatus: "IN_PROGRESS" as const },
      { createdAt: ist("2026-12-01", "14:00"), fromStatus: "IN_PROGRESS" as const, toStatus: "PENDING_APPROVAL" as const },
      { createdAt: ist("2026-12-03", "12:00"), fromStatus: "PENDING_APPROVAL" as const, toStatus: "COMPLETED" as const },
    ];
    const span = taskSpan(cal, t);
    const held = heldHours(stageDurations(t, events, ist("2026-12-04", "10:00"), span));
    expect(held.assignee).toBe(4);
    expect(held.reviewer).toBe(4 + 2); // 1 Dec 14–18, 3 Dec 10–12
    expect(totalReviewWaitHours(events, ist("2026-12-04", "10:00"), span)).toBe(6);
  });
});

describe("overnight custom hours", () => {
  it("8 PM to 2 AM counts across midnight, on the shift's working days", () => {
    const c = emptyCalendar(TZ, { custom: new Map([["n1", [{ from: "2026-12-01", until: null, start: 20 * 60, end: 2 * 60 }]]]) });
    // Tue 1 Dec 9 PM to Wed 2 Dec 1 AM: all inside the shift.
    expect(workingHours(c, "n1", ist("2026-12-01", "21:00"), ist("2026-12-02", "01:00"))).toBe(4);
    // Wed 2 Dec 10 AM to 6 PM: outside it.
    expect(workingHours(c, "n1", ist("2026-12-02", "10:00"), ist("2026-12-02", "18:00"))).toBe(0);
    // Sat 5 Dec 8 PM shift runs into Sunday 2 AM; nothing starts on Sunday night.
    expect(workingHours(c, "n1", ist("2026-12-05", "20:00"), ist("2026-12-07", "03:00"))).toBe(6);
  });
});
