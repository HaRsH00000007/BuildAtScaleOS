"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertPermission, getCurrentUser } from "@/lib/auth";
import { currentWeekStart, REPORT_INCLUDE, reportContent } from "@/lib/client-report-data";
import { db } from "@/lib/db";
import { toActionError, type ActionState } from "@/lib/actions";

// Weekly client report: save the draft's choices, approve it (Saturday 10:00 or now), undo, mark as sent.
// Nothing is emailed or sent on WhatsApp from here yet; approval freezes the report so it can be copied and sent.

const SUMMARY_MAX = 600;

function choices(formData: FormData, shownTaskIds: string[], hiddenTaskIds: string[], contactIds: string[]) {
  const ticked = new Set(formData.getAll("task").map(String));
  const recipients = formData.getAll("recipient").map(String).filter((id) => contactIds.includes(id));
  const summary = String(formData.get("summary") ?? "").trim();
  return {
    excludedTaskIds: shownTaskIds.filter((id) => !ticked.has(id)),
    includedTaskIds: hiddenTaskIds.filter((id) => ticked.has(id)),
    recipientIds: recipients,
    recipientsSet: true,
    summary: summary.slice(0, SUMMARY_MAX) || null,
  };
}

export async function saveReport(reportId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  let target: string | null = null;
  try {
    await assertPermission("clients.manage");
    const user = (await getCurrentUser())!;
    const report = await db.clientReport.findUniqueOrThrow({ where: { id: reportId }, include: REPORT_INCLUDE });
    if (report.status !== "DRAFT") return { error: "This report is already approved. Undo the approval to change it." };
    // A draft from an earlier week has expired: it can't go out late (live test, Dec 2026).
    if (report.weekStart.toISOString().slice(0, 10) < currentWeekStart()) return { error: "This draft is from an earlier week and has expired. This week's report is on Reports to approve." };
    const shown = String(formData.get("shownTaskIds") ?? "").split(",").filter(Boolean);
    const hidden = String(formData.get("hiddenTaskIds") ?? "").split(",").filter(Boolean);
    const data = choices(
      formData,
      shown,
      hidden,
      report.client.contacts.map((c) => c.id),
    );
    // A summary equal to the drafted one stays automatic, so it keeps up with later task changes.
    const drafted = await reportContent({ ...report, summary: null, excludedTaskIds: data.excludedTaskIds, includedTaskIds: data.includedTaskIds, recipientIds: data.recipientIds, recipientsSet: true });
    if (data.summary === drafted.summary) data.summary = null;
    const intent = String(formData.get("intent") ?? "save");
    if (intent === "sat" || intent === "now") {
      if (!data.recipientIds.length) return { error: report.client.contacts.length ? "Pick at least one person to send the report to." : "This client has no contacts yet. Add them on the client first." };
      const updated = { ...report, ...data };
      const content = await reportContent(updated);
      await db.clientReport.update({
        where: { id: reportId },
        data: { ...data, status: intent === "now" ? "SEND_NOW" : "SCHEDULED", content: content as unknown as Prisma.InputJsonValue, approvedById: user.id, approvedAt: new Date() },
      });
      target = `/clients/reports/${reportId}?view=${formData.get("view") === "wa" ? "wa" : "email"}`;
    } else {
      await db.clientReport.update({ where: { id: reportId }, data });
    }
    revalidatePath("/clients");
    revalidatePath(`/clients/reports/${reportId}`);
  } catch (err) {
    return toActionError(err);
  }
  if (target) redirect(target);
  return {};
}

export async function undoApproval(reportId: string): Promise<void> {
  await assertPermission("clients.manage");
  await db.clientReport.update({ where: { id: reportId }, data: { status: "DRAFT", content: Prisma.DbNull, approvedById: null, approvedAt: null, sentAt: null } });
  revalidatePath("/clients");
  revalidatePath(`/clients/reports/${reportId}`);
}

export async function markSent(reportId: string): Promise<void> {
  await assertPermission("clients.manage");
  await db.clientReport.update({ where: { id: reportId, status: { in: ["SCHEDULED", "SEND_NOW"] } }, data: { status: "SENT", sentAt: new Date() } });
  revalidatePath("/clients");
  revalidatePath(`/clients/reports/${reportId}`);
}
