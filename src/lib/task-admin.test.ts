import { describe, expect, it } from "vitest";
import { canCancelTask, canDeleteTask, canEditBrief, canEditTask, canRestoreTask, needsDateReason } from "./task-admin";

const creator = { isAssigner: true, isAdmin: false };
const admin = { isAssigner: false, isAdmin: true };
const nobody = { isAssigner: false, isAdmin: false };

describe("edit, delete and cancel", () => {
  it("whoever assigned it edits only in Backlog; an admin while live", () => {
    expect(canEditTask("PIPELINE", creator)).toBe(true);
    expect(canEditTask("IN_PROGRESS", creator)).toBe(false);
    expect(canEditTask("IN_PROGRESS", admin)).toBe(true);
    expect(canEditTask("COMPLETED", admin)).toBe(false);
    expect(canEditTask("PIPELINE", nobody)).toBe(false);
  });

  it("deletes only a Backlog task with nothing submitted", () => {
    expect(canDeleteTask("PIPELINE", 0, creator)).toBe(true);
    expect(canDeleteTask("PIPELINE", 1, creator)).toBe(false);
    expect(canDeleteTask("IN_PROGRESS", 0, admin)).toBe(false);
  });

  it("an admin cancels what can't be deleted, and restores within 30 days", () => {
    expect(canCancelTask("IN_PROGRESS", 0, admin)).toBe(true);
    expect(canCancelTask("PIPELINE", 0, admin)).toBe(false); // delete instead
    expect(canCancelTask("IN_PROGRESS", 0, creator)).toBe(false);
    const now = new Date("2026-12-10T12:00:00Z");
    expect(canRestoreTask({ status: "CANCELLED", cancelledAt: new Date("2026-11-20T12:00:00Z") }, now, admin)).toBe(true);
    expect(canRestoreTask({ status: "CANCELLED", cancelledAt: new Date("2026-11-01T12:00:00Z") }, now, admin)).toBe(false);
    expect(canRestoreTask({ status: "CANCELLED", cancelledAt: new Date("2026-12-01T12:00:00Z") }, now, creator)).toBe(false);
  });

  it("the brief stays editable until Done; a moved deadline after Backlog needs a reason", () => {
    expect(canEditBrief("PENDING_APPROVAL", creator)).toBe(true);
    expect(canEditBrief("COMPLETED", admin)).toBe(false);
    expect(canEditBrief("IN_PROGRESS", nobody)).toBe(false);
    expect(needsDateReason("PIPELINE", true)).toBe(false);
    expect(needsDateReason("IN_PROGRESS", true)).toBe(true);
    expect(needsDateReason("IN_PROGRESS", false)).toBe(false);
  });
});
