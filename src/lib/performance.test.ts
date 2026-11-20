import { describe, expect, it } from "vitest";
import { leaderboard, lockDayLabel, monthScore, monthsBetween, speedPoints, tierFor, workloadPoints, type ScoreTask } from "./performance";

const TZ = "Asia/Kolkata";
const now = new Date("2026-11-28T06:00:00Z");
const hoursBefore = (d: Date, h: number) => new Date(d.getTime() - h * 3_600_000);

function task(o: Partial<ScoreTask> & { finishedAt?: Date | null } = {}): ScoreTask {
  const finishedAt = o.finishedAt === undefined ? new Date("2026-11-10T06:00:00Z") : o.finishedAt;
  return {
    assigneeId: "sam",
    status: "COMPLETED",
    deadline: new Date("2026-11-20T00:00:00Z"),
    completedDate: finishedAt,
    assignedDate: finishedAt ? hoursBefore(finishedAt, 36) : new Date("2026-11-02T06:00:00Z"),
    revisionCount: 0,
    ...o,
  };
}

describe("balanced appraisal score (UI handoff)", () => {
  it("reproduces the handoff's November example: 86.2, Tier 1", () => {
    const late = new Date("2026-11-25T06:00:00Z");
    const tasks = [
      ...Array.from({ length: 8 }, () => task()), // on time
      task({ finishedAt: late }),
      task({ finishedAt: late }), // 2 late → 80% on time
      task({ deadline: null, assignedDate: new Date("2026-11-03T06:00:00Z"), completedDate: new Date("2026-11-04T18:00:00Z") }),
      task({ deadline: null, assignedDate: new Date("2026-11-03T06:00:00Z"), completedDate: new Date("2026-11-04T18:00:00Z") }),
      task({ status: "IN_PROGRESS", finishedAt: null }),
    ].map((t, i) => ({ ...t, revisionCount: i < 3 ? 1 : 0 })); // 3 of 12 done needed revisions
    const s = monthScore(tasks, "2026-11", now, TZ, 4)!;
    expect(s.parts.map((p) => p.pts)).toEqual([32.3, 28, 11.3, 7.6, 7]);
    expect(s.score).toBe(86.2);
    expect(s.tier).toBe("Tier 1");
    expect(s.done).toBe(12);
    expect(s.late).toBe(2);
    expect(s.parts[2].basis).toBe("9 of 12 with no revisions");
  });

  it("has no score for a month with nothing due, and ignores declined work", () => {
    expect(monthScore([task({ status: "DECLINED" })], "2026-11", now, TZ)).toBeNull();
    expect(monthScore([task()], "2026-10", now, TZ)).toBeNull();
  });

  it("scores nothing-yet parts as zero", () => {
    const s = monthScore([task({ status: "IN_PROGRESS", finishedAt: null })], "2026-11", now, TZ)!;
    expect(s.parts.find((p) => p.key === "speed")!.pts).toBe(0);
    expect(s.parts.find((p) => p.key === "onTime")!.basis).toBe("Nothing handed in yet");
    expect(s.score).toBe(7); // workload only
  });

  it("clamps speed to 1–8 and takes 1.2 off per task over five", () => {
    expect(speedPoints(0)).toBe(8);
    expect(speedPoints(500)).toBe(1);
    expect(workloadPoints(5)).toBe(7);
    expect(workloadPoints(7)).toBeCloseTo(4.6);
    expect(workloadPoints(20)).toBe(0);
  });

  it("names tiers at 85, 70 and 50", () => {
    expect([90, 85, 84.9, 70, 50, 49.9].map(tierFor)).toEqual(["Tier 1", "Tier 1", "Tier 2", "Tier 2", "Tier 3", "Tier 4"]);
  });

  it("ranks the leaderboard by score and leaves out people with nothing due", () => {
    const tasks = [task({ assigneeId: "a" }), task({ assigneeId: "b", finishedAt: new Date("2026-11-25T06:00:00Z") })];
    const board = leaderboard(
      [
        { id: "a", name: "Asha" },
        { id: "b", name: "Bilal" },
        { id: "c", name: "Chen" },
      ],
      tasks,
      "2026-11",
      now,
      TZ,
    );
    expect(board.map((r) => [r.name, r.rank])).toEqual([
      ["Asha", 1],
      ["Bilal", 2],
    ]);
  });

  it("lists months and the day each locks", () => {
    expect(monthsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(lockDayLabel("2026-11")).toBe("1 Dec");
    expect(lockDayLabel("2026-12")).toBe("1 Jan");
  });
});
