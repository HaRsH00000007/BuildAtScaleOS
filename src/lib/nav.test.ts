import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES } from "./permissions";
import { visibleNav } from "./nav";

describe("visibleNav", () => {
  it("shows an employee the shared Ops screens without admin or manager screens", () => {
    const labels = visibleNav(DEFAULT_ROLES.Employee!.permissions).map((i) => i.label);
    expect(labels).toEqual(["Home", "Projects", "Tasks", "My Tasks", "Daily Desk", "Delivery Canvas", "My performance", "Settings"]);
  });
  it("moves a section heading to the first visible item", () => {
    const items = visibleNav(DEFAULT_ROLES.Employee!.permissions);
    expect(items[0]!.section).toBeUndefined(); // Home sits above the sections
    expect(items[1]!.section).toBe("Ops Tracker");
    expect(items.slice(2).every((i) => !i.section)).toBe(true);
  });
  it("gives Management every item with both headings", () => {
    const items = visibleNav(DEFAULT_ROLES.Management!.permissions);
    expect(items).toHaveLength(14);
    expect(items.filter((i) => i.section).map((i) => i.section)).toEqual(["Ops Tracker", "Admin"]);
  });
});

describe("pipeline-only sidebar (UI handoff)", () => {
  it("shows everyone Home, Tasks, Clients & Projects (their own projects), My performance and Settings", async () => {
    const { PIPELINE_ONLY_NAV } = await import("./nav");
    expect(visibleNav(DEFAULT_ROLES.Employee!.permissions, PIPELINE_ONLY_NAV).map((i) => i.label)).toEqual(["Home", "Tasks", "Clients & Projects", "My performance", "Settings"]);
    expect(visibleNav(DEFAULT_ROLES.Management!.permissions, PIPELINE_ONLY_NAV).map((i) => i.label)).toEqual(["Home", "Tasks", "Clients & Projects", "My performance", "Settings"]);
  });
});
