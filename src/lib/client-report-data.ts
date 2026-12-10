import "server-only";
import type { ClientReport, ClientReportStatus, Prisma } from "@prisma/client";
import { buildReport, reportWeekStart, type ReportContent, type ReportTask } from "./client-report";
import { db } from "./db";
import { TIME_ZONE } from "./org";

// Loads and drafts weekly client reports. Drafts are created the first time someone opens Clients › Reports to approve
// (or a report) after Friday 6 PM, for every client with reports switched on and at least one active project.

const TASK_SELECT = {
  id: true,
  title: true,
  status: true,
  deadline: true,
  deadlineTime: true,
  completedDate: true,
  assignedDate: true,
  startDate: true,
  underReviewAt: true,
  firstSubmittedDate: true,
  firstSubmittedTime: true,
  revisionCount: true,
  hideFromClientReport: true,
  clientAction: true,
  blockerType: { select: { name: true } },
} satisfies Prisma.TaskSelect;

export const currentWeekStart = (now = new Date()) => reportWeekStart(now, TIME_ZONE);
export const weekDate = (day: string) => new Date(`${day}T00:00:00Z`);

const clientTasksWhere = (clientId: string): Prisma.TaskWhereInput => ({ project: { OR: [{ clientId }, { otherClients: { some: { clientId } } }] } });

export async function loadReportTasks(clientId: string): Promise<ReportTask[]> {
  const rows = await db.task.findMany({ where: clientTasksWhere(clientId), select: TASK_SELECT });
  return rows.map(({ blockerType, ...t }) => ({ ...t, blockerName: blockerType?.name ?? null }));
}

/** Clients that get a report this week: reports not paused and an active project of their own or shared. */
export async function reportingClients() {
  return db.client.findMany({
    where: { reportsPaused: false, archivedAt: null, OR: [{ projects: { some: { status: "ACTIVE" } } }, { sharedProjects: { some: { project: { status: "ACTIVE" } } } }] },
    orderBy: { name: "asc" },
    select: { id: true },
  });
}

/** Makes sure every reporting client has a draft for the current week. */
export async function ensureWeekDrafts(now = new Date()): Promise<string> {
  const week = currentWeekStart(now);
  const clients = await reportingClients();
  if (clients.length) await db.clientReport.createMany({ data: clients.map((c) => ({ clientId: c.id, weekStart: weekDate(week) })), skipDuplicates: true });
  return week;
}

type ReportWithClient = ClientReport & {
  client: { name: string; reportByEmail: boolean; reportByWhatsapp: boolean; contacts: { id: string; name: string; email: string | null; whatsapp: string | null; getsReport: boolean }[] };
};

/** Contacts the report goes to: the ones picked on the draft, or everyone who gets the report. */
export function recipientsOf(r: ReportWithClient) {
  return r.client.contacts.filter((c) => (r.recipientsSet ? r.recipientIds.includes(c.id) : c.getsReport));
}

/** The report as it stands: frozen once approved, otherwise drafted live from the tasks. */
export async function reportContent(r: ReportWithClient, now = new Date(), tasks?: ReportTask[]): Promise<ReportContent> {
  if (r.status !== "DRAFT" && r.content) return r.content as unknown as ReportContent;
  return buildReport({
    client: r.client.name,
    tasks: tasks ?? (await loadReportTasks(r.clientId)),
    weekStart: r.weekStart.toISOString().slice(0, 10),
    now,
    timeZone: TIME_ZONE,
    choice: { excludedTaskIds: r.excludedTaskIds, includedTaskIds: r.includedTaskIds, summary: r.summary },
    contacts: recipientsOf(r),
    byEmail: r.client.reportByEmail,
    byWhatsapp: r.client.reportByWhatsapp,
  });
}

export const REPORT_INCLUDE = {
  client: { select: { name: true, reportByEmail: true, reportByWhatsapp: true, accountLead: { select: { name: true } }, contacts: { orderBy: { createdAt: "asc" as const } } } },
} satisfies Prisma.ClientReportInclude;

/** This week's reports, drafted where missing. */
export async function weekReports(now = new Date()) {
  const week = await ensureWeekDrafts(now);
  const reports = await db.clientReport.findMany({ where: { weekStart: weekDate(week) }, include: REPORT_INCLUDE, orderBy: { client: { name: "asc" } } });
  const rows = await Promise.all(reports.map(async (r) => ({ report: r, content: await reportContent(r, now) })));
  return { week, rows };
}

/** Reports still waiting for approval this week (the sidebar badge). Does not draft, so it stays cheap. */
export async function reportsToApprove(now = new Date()): Promise<number> {
  const week = currentWeekStart(now);
  const [clients, decided] = await Promise.all([
    reportingClients(),
    db.clientReport.count({ where: { weekStart: weekDate(week), status: { not: "DRAFT" as ClientReportStatus } } }),
  ]);
  return Math.max(0, clients.length - decided);
}
