import { describe, expect, it } from "vitest";
import { addDays, applyChips, chipMatches, type ChipTask } from "./task-chips";

const me = "me";
const today = "2026-11-14";
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const t = (o: Partial<ChipTask>): ChipTask => ({ status: "IN_PROGRESS", deadline: day("2026-11-20"), assigneeId: me, reviewerId: null, assignedById: "lead", ...o });

describe("Tasks chips (UI handoff)", () => {
  it("adds days across a month end", () => {
    expect(addDays("2026-11-28", 7)).toBe("2026-12-05");
  });

  it("Open hides done and declined work", () => {
    expect(chipMatches("open", t({}), me, today)).toBe(true);
    expect(chipMatches("open", t({ status: "COMPLETED" }), me, today)).toBe(false);
    expect(chipMatches("open", t({ status: "DECLINED" }), me, today)).toBe(false);
    expect(chipMatches("open", t({ status: "CLIENT_REVIEW" }), me, today)).toBe(true);
  });

  it("Due this week covers the next seven days and anything overdue", () => {
    expect(chipMatches("week", t({ deadline: day("2026-11-21") }), me, today)).toBe(true);
    expect(chipMatches("week", t({ deadline: day("2026-11-22") }), me, today)).toBe(false);
    expect(chipMatches("week", t({ deadline: day("2026-11-10") }), me, today)).toBe(true);
    expect(chipMatches("week", t({ deadline: null }), me, today)).toBe(false);
  });

  it("Overdue counts only work still with the assignee", () => {
    expect(chipMatches("overdue", t({ deadline: day("2026-11-13") }), me, today)).toBe(true);
    expect(chipMatches("overdue", t({ deadline: day("2026-11-14") }), me, today)).toBe(false);
    expect(chipMatches("overdue", t({ deadline: day("2026-11-13"), status: "PENDING_APPROVAL" }), me, today)).toBe(false);
  });

  it("Waiting on me is work in review where I am the reviewer, or assigned it with no reviewer", () => {
    expect(chipMatches("waiting", t({ status: "PENDING_APPROVAL", reviewerId: me }), me, today)).toBe(true);
    expect(chipMatches("waiting", t({ status: "CLIENT_REVIEW", reviewerId: me }), me, today)).toBe(true);
    expect(chipMatches("waiting", t({ status: "PENDING_APPROVAL", reviewerId: null, assignedById: me }), me, today)).toBe(true);
    expect(chipMatches("waiting", t({ status: "PENDING_APPROVAL", reviewerId: "someone", assignedById: me }), me, today)).toBe(false);
    expect(chipMatches("waiting", t({ status: "IN_PROGRESS", reviewerId: me }), me, today)).toBe(false);
  });

  it("Blocked is On hold; Done is approved work", () => {
    expect(chipMatches("blocked", t({ status: "ON_HOLD" }), me, today)).toBe(true);
    expect(chipMatches("done", t({ status: "COMPLETED" }), me, today)).toBe(true);
    expect(chipMatches("done", t({ status: "PENDING_APPROVAL" }), me, today)).toBe(false);
  });

  it("Just me scopes counts and list to my tasks, except Waiting on me", () => {
    const tasks = [t({}), t({ assigneeId: "other" }), t({ assigneeId: "other", status: "PENDING_APPROVAL", reviewerId: me }), t({ status: "COMPLETED" })];
    const mine = applyChips(tasks, "mine", "open", me, today);
    expect(mine.counts).toEqual({ open: 1, week: 1, overdue: 0, waiting: 1, blocked: 0, done: 1 });
    expect(mine.shown).toHaveLength(1);
    const everyone = applyChips(tasks, "all", "open", me, today);
    expect(everyone.counts.open).toBe(3);
    expect(applyChips(tasks, "mine", "waiting", me, today).shown).toEqual([tasks[2]]);
    expect(applyChips(tasks, "all", undefined, me, today).shown).toHaveLength(4);
  });
});
