import { describe, expect, it } from "vitest";
import { buildReport, clientActions, draftedLabel, emailText, reportWeekStart, visible, weekLabel, type ReportTask } from "./client-report";

const TZ = "Asia/Kolkata";
const t = (o: Partial<ReportTask>): ReportTask => ({
  id: Math.random().toString(36).slice(2),
  title: "Task",
  status: "IN_PROGRESS",
  deadline: new Date("2026-11-20T00:00:00Z"),
  completedDate: null,
  assignedDate: new Date("2026-11-02T06:00:00Z"),
  revisionCount: 0,
  hideFromClientReport: false,
  blockerName: null,
  clientAction: null,
  ...o,
});

describe("weekly client report (UI handoff)", () => {
  it("shows this week's report from Friday 6 PM IST, last week's before", () => {
    // Fri 13 Nov 2026, 17:59 IST = 12:29 UTC
    expect(reportWeekStart(new Date("2026-11-13T12:29:00Z"), TZ)).toBe("2026-11-01");
    expect(reportWeekStart(new Date("2026-11-13T12:30:00Z"), TZ)).toBe("2026-11-08");
    expect(reportWeekStart(new Date("2026-11-15T04:00:00Z"), TZ)).toBe("2026-11-08"); // Sunday morning
  });

  it("labels the week and the draft time", () => {
    expect(weekLabel("2026-11-08")).toBe("8 to 14 Nov");
    expect(weekLabel("2026-11-29")).toBe("29 Nov to 5 Dec");
    expect(draftedLabel("2026-11-08")).toBe("13 Nov 2026, 6:00 PM");
  });

  it("hides tasks marked hidden from client reports unless added back, and drops left-out ones", () => {
    const hidden = t({ id: "h", hideFromClientReport: true });
    expect(visible(hidden, { excludedTaskIds: [], includedTaskIds: [] })).toBe(false);
    expect(visible(hidden, { excludedTaskIds: [], includedTaskIds: ["h"] })).toBe(true);
    expect(visible(t({ id: "x" }), { excludedTaskIds: ["x"], includedTaskIds: [] })).toBe(false);
  });

  it("asks the client for the client action on blocked work", () => {
    expect(clientActions([t({ status: "ON_HOLD", clientAction: "Share the 3D render by 17 Nov" }), t({ status: "ON_HOLD", blockerName: "Waiting on client", title: "Landing copy" }), t({ status: "ON_HOLD", blockerName: "Technical blocker" })])).toEqual([
      "Share the 3D render by 17 Nov.",
      "Landing copy: waiting on your input.",
    ]);
  });

  it("builds review, preview and action parts with counts and a WhatsApp text", () => {
    const tasks = [
      t({ id: "a", title: "Product showcase reel", status: "COMPLETED", deadline: new Date("2026-11-12T00:00:00Z"), completedDate: new Date("2026-11-12T06:00:00Z") }),
      t({ id: "b", title: "Video playback fix", status: "COMPLETED", revisionCount: 1, deadline: new Date("2026-11-14T00:00:00Z"), completedDate: new Date("2026-11-14T06:00:00Z") }),
      t({ id: "c", title: "Lead form webhook", status: "COMPLETED", deadline: new Date("2026-11-09T00:00:00Z"), completedDate: new Date("2026-11-10T06:00:00Z") }),
      t({ id: "d", title: "Hero thumbnail", deadline: new Date("2026-11-20T00:00:00Z") }),
      t({ id: "e", title: "Internal QA checklist", status: "COMPLETED", hideFromClientReport: true, completedDate: new Date("2026-11-11T06:00:00Z") }),
      t({ id: "f", title: "Landing copy", status: "ON_HOLD", clientAction: "Approve the fee details" }),
      t({ id: "g", title: "Old work", status: "COMPLETED", completedDate: new Date("2026-11-03T06:00:00Z"), deadline: new Date("2026-11-04T00:00:00Z") }),
    ];
    const r = buildReport({
      client: "Bioarc",
      tasks,
      weekStart: "2026-11-08",
      now: new Date("2026-11-13T13:00:00Z"),
      timeZone: TZ,
      choice: { excludedTaskIds: [], includedTaskIds: [], summary: null },
      contacts: [{ name: "Riya Mehta", email: "r@x.test", whatsapp: "+91 1" }],
      byEmail: true,
      byWhatsapp: true,
    });
    expect(r.week).toBe("8 to 14 Nov");
    expect(r.done.map((d) => [d.title, d.meta])).toEqual([
      ["Video playback fix", "14 Nov · 1 revision"],
      ["Product showcase reel", "12 Nov · on time"],
      ["Lead form webhook", "10 Nov · 1 day late"],
    ]);
    expect(r.next.map((d) => d.meta)).toEqual(["due 20 Nov", "due 20 Nov"]);
    expect(r.actions).toEqual(["Approve the fee details."]);
    expect(r.delivered).toBe("4 / 6"); // the hidden QA task is left out
    expect(r.onTime).toBe(75);
    expect(r.needs).toBe(1);
    expect(r.summary.startsWith("Hi Riya, this week we delivered Video playback fix, Product showcase reel and Lead form webhook.")).toBe(true);
    expect(r.recipients).toEqual([{ name: "Riya Mehta", channels: "email + WhatsApp" }]);
    expect(r.whatsapp.split("\n")[0]).toBe("*Bioarc · week of 8 to 14 Nov*");
    expect(r.whatsapp).toContain("*Need from you:* Approve the fee details.");
    expect(emailText(r)).toContain("3 · Action: what we need from you\n- Approve the fee details.");
  });

  it("keeps an edited summary and leaves out unticked tasks", () => {
    const tasks = [t({ id: "a", title: "Reel", status: "COMPLETED", completedDate: new Date("2026-11-12T06:00:00Z") })];
    const r = buildReport({
      client: "ASF",
      tasks,
      weekStart: "2026-11-08",
      now: new Date("2026-11-13T13:00:00Z"),
      timeZone: TZ,
      choice: { excludedTaskIds: ["a"], includedTaskIds: [], summary: "Hello from us" },
      contacts: [],
      byEmail: true,
      byWhatsapp: false,
    });
    expect(r.summary).toBe("Hello from us");
    expect(r.done).toEqual([]);
  });
});
