import { describe, expect, it } from "vitest";
import { insights, type InsightTask } from "./insights";

const TZ = "Asia/Kolkata";
const now = new Date("2026-11-20T06:00:00Z");
const h = (iso: string) => new Date(iso);
let n = 0;
const t = (o: Partial<InsightTask>): InsightTask => ({
  id: `t${++n}`,
  code: `TSK-${n}`,
  title: `Task ${n}`,
  status: "IN_PROGRESS",
  assigneeId: "sam",
  assigneeName: "Sam",
  clientName: "ASF",
  revisionCount: 0,
  deadline: h("2026-11-25T00:00:00Z"),
  completedDate: null,
  assignedDate: h("2026-11-10T06:00:00Z"),
  events: [],
  ...o,
});

describe("pipeline insights (UI handoff)", () => {
  it("counts the backlog by stage, the oldest open work and workload over five", () => {
    const tasks = [
      t({ status: "PIPELINE", assignedDate: h("2026-11-01T06:00:00Z") }),
      ...Array.from({ length: 6 }, () => t({ assigneeId: "manvi" })),
      t({ status: "ON_HOLD", deadline: h("2026-11-15T00:00:00Z") }),
      t({ status: "COMPLETED", completedDate: h("2026-11-12T06:00:00Z") }),
      t({ status: "DECLINED" }),
    ];
    const r = insights(tasks, "2026-11", now, TZ, [
      { id: "sam", name: "Sam" },
      { id: "manvi", name: "Manvi" },
    ]);
    expect(r.openCount).toBe(8);
    expect(r.inProgress).toBe(6);
    expect(r.backlog.find((b) => b.status === "ON_HOLD")!.count).toBe(1);
    expect(r.oldest[0]!.daysOpen).toBe(19);
    expect(r.load).toEqual([
      { id: "manvi", name: "Manvi", active: 6 },
      { id: "sam", name: "Sam", active: 1 },
    ]);
  });

  it("averages review wait and days per stage, and names the slowest stage", () => {
    const done = t({
      status: "COMPLETED",
      revisionCount: 1,
      assignedDate: h("2026-11-10T00:00:00Z"),
      completedDate: h("2026-11-16T00:00:00Z"),
      events: [
        { createdAt: h("2026-11-11T00:00:00Z"), fromStatus: "PIPELINE", toStatus: "IN_PROGRESS" },
        { createdAt: h("2026-11-12T00:00:00Z"), fromStatus: "IN_PROGRESS", toStatus: "PENDING_APPROVAL" },
        { createdAt: h("2026-11-12T12:00:00Z"), fromStatus: "PENDING_APPROVAL", toStatus: "REJECTED" },
        { createdAt: h("2026-11-15T12:00:00Z"), fromStatus: "REJECTED", toStatus: "PENDING_APPROVAL" },
        { createdAt: h("2026-11-16T00:00:00Z"), fromStatus: "PENDING_APPROVAL", toStatus: "COMPLETED" },
      ],
    });
    const r = insights([done], "2026-11", now, TZ, []);
    expect(r.avgReviewWait).toBe(24); // 12 h + 12 h under review
    expect(r.revisionsPerTask).toBe(1);
    expect(r.stageDays.map((s) => [s.status, s.days])).toEqual([
      ["PIPELINE", 1],
      ["IN_PROGRESS", 1],
      ["PENDING_APPROVAL", 1],
      ["REJECTED", 3],
    ]);
    expect(r.slowest!.status).toBe("REJECTED");
    expect(r.onTime).toBe(100);
  });
});
