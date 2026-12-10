import { describe, expect, it } from "vitest";
import { answerBy, canAskMoreTime, clock, dateState, formatDue, formatInstant, judgeDate, needsAsk, type AgreementTask } from "./deadline-agreement";
import { afterWorkingHours, emptyCalendar } from "./work-clock";

const TZ = "Asia/Kolkata";
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:30`);
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const base: AgreementTask = { status: "PIPELINE", deadline: day("2026-12-18"), deadlineTime: "18:00", dateAskedAt: null, dateAgreedAt: null, proposedDeadline: null, proposedTime: null, proposedAt: null };

describe("dateState", () => {
  it("asks until answered, then waits on a request, then settles", () => {
    expect(dateState({ ...base, dateAskedAt: ist("2026-12-10", "11:00") })).toBe("ask");
    expect(dateState({ ...base, dateAskedAt: ist("2026-12-10", "11:00"), proposedAt: ist("2026-12-10", "12:00") })).toBe("requested");
    expect(dateState({ ...base, dateAskedAt: ist("2026-12-10", "11:00"), dateAgreedAt: ist("2026-12-10", "12:00") })).toBe("settled");
    // Older tasks were never asked.
    expect(dateState(base)).toBe("settled");
  });

  it("asks only when someone else assigned the task", () => {
    expect(needsAsk({ assigneeId: "a", assignedById: "b" })).toBe(true);
    expect(needsAsk({ assigneeId: "a", assignedById: "a" })).toBe(false);
  });
});

describe("answerBy (one working day)", () => {
  const cal = emptyCalendar(TZ);
  it("is eight working hours later, skipping nights and Sundays", () => {
    // Thu 10 Dec 2 PM → 4 h left Thursday + 4 h Friday → Fri 2 PM.
    expect(answerBy(cal, null, ist("2026-12-10", "14:00"))).toEqual(ist("2026-12-11", "14:00"));
    // Sat 12 Dec 3 PM → 3 h Saturday, Sunday off, 5 h Monday → Mon 3 PM.
    expect(answerBy(cal, null, ist("2026-12-12", "15:00"))).toEqual(ist("2026-12-14", "15:00"));
    // Asked at night: the clock starts at 10 AM the next working day.
    expect(answerBy(cal, null, ist("2026-12-10", "22:00"))).toEqual(ist("2026-12-11", "18:00"));
  });

  it("pauses for the answerer's leave", () => {
    const leave = emptyCalendar(TZ, { leave: new Map([["u1", [{ from: "2026-12-11", to: "2026-12-11", half: "FULL" }]]]) });
    expect(afterWorkingHours(leave, "u1", ist("2026-12-10", "14:00"), 8)).toEqual(ist("2026-12-12", "14:00"));
  });
});

describe("judgeDate", () => {
  const now = ist("2026-12-10", "12:00");
  const input = (d: string, t = "18:00", reason = "") => ({ day: d, time: t, reason });

  it("a later date needs a reason", () => {
    expect(judgeDate(base, input("2026-12-21"), false, now, TZ, "Sam")).toEqual({ error: "Add a reason, so Sam knows why." });
    const ok = judgeDate(base, input("2026-12-21", "18:00", "client files late"), false, now, TZ, "Sam");
    expect("kind" in ok && ok.kind).toBe("later");
  });

  it("an earlier date or the same date needs none", () => {
    const early = judgeDate(base, input("2026-12-16"), false, now, TZ, "Sam");
    expect("kind" in early && early.kind).toBe("earlier");
    const same = judgeDate(base, input("2026-12-18"), false, now, TZ, "Sam");
    expect("kind" in same && same.kind).toBe("same");
  });

  it("rejects the past and, for more time, anything not later", () => {
    expect(judgeDate(base, input("2026-12-10", "11:00"), false, now, TZ, "Sam")).toHaveProperty("error");
    expect(judgeDate(base, input("2026-12-16"), true, now, TZ, "Sam")).toEqual({ error: "Pick a date after the current deadline, 18 Dec 2026, 6:00 PM." });
    expect(judgeDate(base, input(""), false, now, TZ, "Sam")).toEqual({ error: "Pick a date and a time." });
  });
});

describe("canAskMoreTime", () => {
  const now = ist("2026-12-10", "12:00");
  it("only while working, before the deadline, with nothing waiting", () => {
    expect(canAskMoreTime({ ...base, status: "IN_PROGRESS" }, now, TZ)).toBe(true);
    expect(canAskMoreTime({ ...base, status: "IN_PROGRESS" }, ist("2026-12-18", "18:30"), TZ)).toBe(false);
    expect(canAskMoreTime({ ...base, status: "PENDING_APPROVAL" }, now, TZ)).toBe(false);
    expect(canAskMoreTime({ ...base, status: "IN_PROGRESS", proposedAt: now }, now, TZ)).toBe(false);
    expect(canAskMoreTime({ ...base, status: "PIPELINE", dateAskedAt: now }, now, TZ)).toBe(false);
  });
});

describe("formatting", () => {
  it("reads like the handoff", () => {
    expect(formatDue(day("2026-11-20"), "18:00")).toBe("20 Nov 2026, 6:00 PM");
    expect(formatDue(day("2026-11-20"), null)).toBe("20 Nov 2026");
    expect(clock("09:30")).toBe("9:30 AM");
    expect(clock("00:00")).toBe("12:00 AM");
    expect(formatInstant(ist("2026-12-11", "14:00"), TZ)).toBe("11 Dec 2026, 2:00 PM");
  });
});
