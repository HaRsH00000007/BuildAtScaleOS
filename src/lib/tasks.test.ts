import { describe, expect, it } from "vitest";
import { allowedActions, allowedCommands, applyAction, completionStatus, elapsedHours } from "./tasks";

const assignee = { isAssignee: true, isAssigner: false };
const assigner = { isAssignee: false, isAssigner: true };

describe("task workflow (matches demo board buttons)", () => {
  it("assignee buttons per column", () => {
    expect(allowedCommands("PIPELINE", assignee)).toEqual(["start", "deny", "hold", "complete"]);
    expect(allowedCommands("IN_PROGRESS", assignee)).toEqual(["hold", "complete"]);
    expect(allowedCommands("ON_HOLD", assignee)).toEqual(["unblock"]);
    expect(allowedCommands("PENDING_APPROVAL", assignee)).toEqual([]);
  });

  it("assigner buttons per column", () => {
    // With no reviewer picked, whoever assigned the task reviews it, so they can also mark it done.
    expect(allowedCommands("PIPELINE", assigner)).toEqual(["hold", "complete", "done", "edit", "delete", "reassign"]);
    expect(allowedCommands("IN_PROGRESS", assigner)).toEqual(["hold", "complete", "done", "edit", "delete"]);
    expect(allowedCommands("PENDING_APPROVAL", assigner)).toEqual(["approve", "reject", "client_review"]);
    expect(allowedCommands("CLIENT_REVIEW", assigner)).toEqual(["approve", "reject"]);
    expect(allowedCommands("COMPLETED", assigner)).toEqual(["revert"]);
    expect(allowedCommands("ON_HOLD", assigner)).toEqual(["unblock", "done", "edit", "delete"]);
    expect(allowedCommands("DECLINED", assigner)).toEqual(["reassign"]);
  });

  it("applies transitions and enforces the actor", () => {
    expect(applyAction("PIPELINE", "complete", assignee)).toEqual({ status: "PENDING_APPROVAL" });
    expect(applyAction("PENDING_APPROVAL", "approve", assigner)).toEqual({ status: "COMPLETED" });
    expect(applyAction("PENDING_APPROVAL", "approve", assignee)).toHaveProperty("error");
    expect(applyAction("COMPLETED", "start", assignee)).toHaveProperty("error");
    expect(allowedActions("REJECTED", assignee)).toEqual(["hold", "resume"]);
  });

  it("lets the task's reviewer decide, but not start or reopen", () => {
    const reviewer = { isAssignee: false, isAssigner: false, isReviewer: true };
    expect(allowedActions("PENDING_APPROVAL", reviewer)).toEqual(["approve", "reject", "client_review"]);
    expect(applyAction("PENDING_APPROVAL", "client_review", reviewer)).toEqual({ status: "CLIENT_REVIEW" });
    expect(applyAction("CLIENT_REVIEW", "reject", reviewer)).toEqual({ status: "REJECTED" });
    expect(applyAction("CLIENT_REVIEW", "client_review", reviewer)).toHaveProperty("error");
    expect(allowedActions("COMPLETED", reviewer)).toEqual([]);
    expect(allowedActions("PENDING_APPROVAL", assignee)).toEqual([]);
  });

  it("lets only the reviewer mark a task as done (review feedback)", () => {
    const reviewer = { isAssignee: false, isAssigner: false, isReviewer: true, hasReviewer: true };
    const assignerWithReviewer = { isAssignee: false, isAssigner: true, hasReviewer: true };
    expect(applyAction("IN_PROGRESS", "done", reviewer)).toEqual({ status: "COMPLETED" });
    expect(applyAction("PIPELINE", "done", reviewer)).toEqual({ status: "COMPLETED" });
    expect(applyAction("IN_PROGRESS", "done", assignerWithReviewer)).toHaveProperty("error");
    expect(applyAction("IN_PROGRESS", "done", { ...assignee, hasReviewer: true })).toHaveProperty("error");
    expect(applyAction("IN_PROGRESS", "done", assignee)).toHaveProperty("error");
    // Under review it is closed with Approve, and a finished task cannot be "done" again.
    expect(allowedActions("PENDING_APPROVAL", reviewer)).not.toContain("done");
    expect(applyAction("COMPLETED", "done", reviewer)).toHaveProperty("error");
  });

  it("measures timer stints in hours, capped at 24", () => {
    const t0 = new Date("2026-10-19T10:00:00Z");
    expect(elapsedHours(t0, new Date("2026-10-19T11:30:00Z"))).toBe(1.5);
    expect(elapsedHours(t0, new Date("2026-10-21T10:00:00Z"))).toBe(24);
    expect(elapsedHours(t0, new Date("2026-10-19T09:00:00Z"))).toBe(0);
  });
});

describe("completion rules", () => {
  it("always waits for the reviewer when approval is on (no auto-approval), and completes at once when it is off", () => {
    expect(completionStatus({ approvalRequired: true })).toBe("PENDING_APPROVAL");
    expect(completionStatus({ approvalRequired: false })).toBe("COMPLETED");
  });

  it("only the reviewer or an admin decides, never the assignee (live test, Dec 2026)", () => {
    // The assignee created the task themselves (so they count as its assigner), but someone else reviews it.
    const selfAssigned = { isAssignee: true, isAssigner: true, isReviewer: false, hasReviewer: true };
    expect(allowedActions("PENDING_APPROVAL", selfAssigned)).toEqual([]);
    expect(applyAction("PENDING_APPROVAL", "approve", selfAssigned)).toHaveProperty("error");
    expect(applyAction("IN_PROGRESS", "done", selfAssigned)).toHaveProperty("error");
    // A project manager who isn't the reviewer can't approve either.
    expect(applyAction("PENDING_APPROVAL", "approve", { isAssignee: false, isAssigner: true, isReviewer: false, hasReviewer: true })).toHaveProperty("error");
    // The reviewer and an admin can.
    expect(applyAction("PENDING_APPROVAL", "approve", { isAssignee: false, isAssigner: false, isReviewer: true, hasReviewer: true })).toEqual({ status: "COMPLETED" });
    expect(applyAction("PENDING_APPROVAL", "approve", { isAssignee: false, isAssigner: false, isReviewer: false, hasReviewer: true, isAdmin: true })).toEqual({ status: "COMPLETED" });
    // With no reviewer picked, whoever assigned it decides, unless they are also the assignee.
    expect(applyAction("PENDING_APPROVAL", "approve", { isAssignee: false, isAssigner: true, hasReviewer: false })).toEqual({ status: "COMPLETED" });
    expect(applyAction("PENDING_APPROVAL", "approve", { isAssignee: true, isAssigner: true, hasReviewer: false })).toHaveProperty("error");
  });
});
