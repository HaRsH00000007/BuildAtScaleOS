import { describe, expect, it } from "vitest";
import { attendanceDay, autoCloseAt, shiftFor, shiftLabel, shouldRemind, summarizeDay } from "./attendance";
import { emptyCalendar } from "./work-clock";

const TZ = "Asia/Kolkata";
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:30`);

describe("attendance", () => {
  const cal = emptyCalendar(TZ, {
    holidays: new Set(["2026-12-25"]),
    custom: new Map([["night", [{ from: "2026-12-01", until: null, start: 20 * 60, end: 2 * 60 }]]]),
    leave: new Map([
      ["half", [{ from: "2026-12-08", to: "2026-12-08", half: "HALF" as const, off: { start: 10 * 60, end: 14 * 60 } }]],
      ["full", [{ from: "2026-12-08", to: "2026-12-08", half: "FULL" as const }]],
    ]),
  });

  it("expects the standard day, nothing on Sundays, holidays or full-day leave", () => {
    const s = shiftFor(cal, "u", "2026-12-08")!;
    expect([s.start, s.end]).toEqual([ist("2026-12-08", "10:00"), ist("2026-12-08", "18:00")]);
    expect(shiftFor(cal, "u", "2026-12-13")).toBeNull(); // Sunday
    expect(shiftFor(cal, "u", "2026-12-25")).toBeNull(); // holiday
    expect(shiftFor(cal, "full", "2026-12-08")).toBeNull();
  });

  it("moves the start after a morning half day off", () => {
    const s = shiftFor(cal, "half", "2026-12-08")!;
    expect(s.start).toEqual(ist("2026-12-08", "14:00"));
    expect(shiftLabel(s)).toBe("2 PM to 6 PM");
  });

  it("puts an overnight shift on the day it starts", () => {
    const s = shiftFor(cal, "night", "2026-12-08")!;
    expect(s.end).toEqual(ist("2026-12-09", "02:00"));
    expect(shiftLabel(s)).toBe("8 PM to 2 AM (next day)");
    expect(attendanceDay(cal, "night", ist("2026-12-09", "01:30"))).toBe("2026-12-08");
    expect(attendanceDay(cal, "night", ist("2026-12-09", "19:55"))).toBe("2026-12-09");
    expect(attendanceDay(cal, "u", ist("2026-12-09", "01:30"))).toBe("2026-12-09");
  });

  it("flags late starts, early finishes and missed days, with 10 minutes of grace", () => {
    const shift = shiftFor(cal, "u", "2026-12-08")!;
    const day = summarizeDay("2026-12-08", shift, [{ inAt: ist("2026-12-08", "10:25"), outAt: ist("2026-12-08", "17:30") }], ist("2026-12-08", "20:00"));
    expect(day).toMatchObject({ state: "out", lateMinutes: 25, earlyMinutes: 30, workedMinutes: 425, missed: false });
    const onTime = summarizeDay("2026-12-08", shift, [{ inAt: ist("2026-12-08", "10:08"), outAt: ist("2026-12-08", "18:05") }], ist("2026-12-08", "20:00"));
    expect(onTime).toMatchObject({ lateMinutes: 0, earlyMinutes: 0 });
    expect(summarizeDay("2026-12-08", shift, [], ist("2026-12-08", "18:30"), "2026-12-01").missed).toBe(true);
  });

  it("never counts days before attendance went live (or the person joined) as missed", () => {
    const shift = shiftFor(cal, "u", "2026-12-08")!;
    expect(summarizeDay("2026-12-08", shift, [], ist("2026-12-08", "18:30")).missed).toBe(false); // before 11 Dec
    expect(summarizeDay("2026-12-08", shift, [], ist("2026-12-08", "18:30"), "2026-12-09").missed).toBe(false);
  });

  it("only counts leaving early once the working day is over, and lists every session", () => {
    const shift = shiftFor(cal, "u", "2026-12-14")!;
    const sessions = [
      { inAt: ist("2026-12-14", "13:47"), outAt: ist("2026-12-14", "13:49") },
      { inAt: ist("2026-12-14", "13:52"), outAt: ist("2026-12-14", "13:55") },
    ];
    const midday = summarizeDay("2026-12-14", shift, sessions, ist("2026-12-14", "14:00"));
    expect(midday).toMatchObject({ earlyMinutes: 0, lateMinutes: 227, workedMinutes: 5 });
    expect(midday.sessions).toHaveLength(2);
    expect(midday.lastOut).toEqual(ist("2026-12-14", "13:55"));
    expect(summarizeDay("2026-12-14", shift, sessions, ist("2026-12-14", "18:30")).earlyMinutes).toBe(245);
  });

  it("adds up a break and counts an open session to now", () => {
    const shift = shiftFor(cal, "u", "2026-12-08")!;
    const s = summarizeDay(
      "2026-12-08",
      shift,
      [
        { inAt: ist("2026-12-08", "14:00"), outAt: null },
        { inAt: ist("2026-12-08", "10:00"), outAt: ist("2026-12-08", "13:00") },
      ],
      ist("2026-12-08", "15:00"),
    );
    expect(s).toMatchObject({ state: "in", workedMinutes: 240, lastOut: null });
  });

  it("reminds from 30 minutes before the start until the end", () => {
    const shift = shiftFor(cal, "u", "2026-12-08")!;
    const at = (hm: string) => shouldRemind(summarizeDay("2026-12-08", shift, [], ist("2026-12-08", hm)), ist("2026-12-08", hm));
    expect([at("09:20"), at("09:35"), at("17:59"), at("18:00")]).toEqual([false, true, true, false]);
    expect(shouldRemind(summarizeDay("2026-12-13", null, [], ist("2026-12-13", "11:00")), ist("2026-12-13", "11:00"))).toBe(false);
  });

  it("closes a forgotten clock-out at the shift's end, four hours later", () => {
    const shift = shiftFor(cal, "u", "2026-12-08")!;
    const open = { inAt: ist("2026-12-08", "10:00"), outAt: null };
    expect(autoCloseAt(open, shift, ist("2026-12-08", "21:00"))).toBeNull();
    expect(autoCloseAt(open, shift, ist("2026-12-08", "22:01"))).toEqual(ist("2026-12-08", "18:00"));
    expect(autoCloseAt({ inAt: ist("2026-12-08", "19:00"), outAt: null }, shift, ist("2026-12-09", "09:00"))).toEqual(ist("2026-12-08", "19:00"));
  });
});
