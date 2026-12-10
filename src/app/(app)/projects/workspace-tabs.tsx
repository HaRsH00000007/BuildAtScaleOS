import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { Donut } from "@/components/charts";
import { InlineAction } from "@/components/forms";
import { Avatar, Badge, Card, cx, EmptyState, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { formatINR, isMonthScoped, type BillingType } from "@/lib/finance";
import { formatDate, monthLabel, monthRange } from "@/lib/format";
import { FINANCE_KIND_LABEL, TASK_STATUS_LABEL } from "@/lib/labels";
import { todayUtc } from "@/lib/org";
import { STATUS_COLOR, statusBreakdown } from "@/lib/project-health";
import type { ProjectStatus } from "@/lib/ops-portfolio";
import { withParams } from "@/lib/url";
import { isVoid } from "@/lib/ops-metrics";
import { addMember, deleteFinanceEntry, deleteProjectFile, removeMember } from "./actions";
import { FinanceEntryForm, InvoiceUploadForm, ProjectValueForm } from "./workspace-forms";

// Workspace tabs (Harmony order): Overview, Tasks, Files, Members, Deliverables, Expenses, Notes, Invoices.
// Overview, Tasks, Members, Expenses and Invoices work on real data; Files, Deliverables and Notes are not part of
// BuildAtScaleOS yet and say so. Review feedback (Nov 2026): Discussion was removed (the team talks in WhatsApp groups,
// and a second place for messages gets missed); Invoices keeps uploaded copies of the invoices sent to the client.
// Files, Deliverables, Notes, Workstreams and Tasks were removed (live test, Dec 2026): placeholders, or a repeat of
// Tasks. The project's tasks open on Tasks, filtered to the project.
export const TABS = ["overview", "members", "expenses", "invoices"] as const;
export type Tab = (typeof TABS)[number];
/** Tabs that belong to project profitability, hidden while it is switched off (deploy.ts). */
export const FINANCE_TABS: Tab[] = ["expenses", "invoices"];
export const TAB_LABEL: Record<Tab, string> = {
  overview: "Overview",
  members: "Members",
  expenses: "Expenses",
  invoices: "Invoices",
};
const OPEN: Prisma.EnumTaskStatusFilter = { notIn: ["COMPLETED", "DECLINED", "CANCELLED"] };
const DAY = 86_400_000;

type OverviewProject = { id: string; status: ProjectStatus; startDate: Date; endDate: Date | null; description: string | null };

export async function OverviewTab({ project, month }: { project: OverviewProject; month: string }) {
  const today = todayUtc();
  const [counts, overdue, dueSoon] = await Promise.all([
    db.task.groupBy({ by: ["status"], where: { projectId: project.id }, _count: { _all: true } }),
    db.task.count({ where: { projectId: project.id, status: OPEN, deadline: { lt: today } } }),
    db.task.count({ where: { projectId: project.id, status: OPEN, deadline: { gte: today, lt: new Date(today.getTime() + 7 * DAY) } } }),
  ]);
  const c = counts.map((x) => ({ status: x.status, count: x._count._all }));
  const breakdown = statusBreakdown(c);
  const open = breakdown.rows.filter((r) => r.status !== "COMPLETED" && !isVoid(r.status)).reduce((s, r) => s + r.count, 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-4">
        <Card title={<span className="text-lg">Tasks Status</span>}>
          {breakdown.total === 0 ? (
            <EmptyState title="No tasks yet">
              <Link href={`/ops/pipeline?new=1&projectId=${project.id}`} className="text-brand-600 underline">
                Add the first task
              </Link>
            </EmptyState>
          ) : (
            <div className="flex flex-wrap items-center gap-5">
              <Donut label={`${breakdown.total} tasks by status`} slices={breakdown.rows.map((r) => ({ label: TASK_STATUS_LABEL[r.status], value: r.count, color: STATUS_COLOR[r.status] }))}>
                <span className="font-display text-2xl font-bold text-ink">{breakdown.total}</span>
                <span className="text-[11px] text-slate-500">Total Tasks</span>
              </Donut>
              <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
                {breakdown.rows.map((r) => (
                  <li key={r.status} className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[r.status] }} />
                    <span className="flex-1 text-slate-600">{TASK_STATUS_LABEL[r.status]}</span>
                    <span className="font-bold text-ink tabular-nums">{r.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open tasks" value={open} />
        <Stat label="Overdue tasks" value={overdue} tone={overdue > 0 ? "red" : undefined} />
        <Stat label="Due in the next 7 days" value={dueSoon} />
        <Stat label="All tasks" value={<Link href={`/ops/pipeline?project=${project.id}&month=all&scope=all`} className="underline underline-offset-2">Open in Tasks</Link>} />
      </div>

      {project.description && (
        <Card title="About this project">
          <p className="text-sm whitespace-pre-wrap text-slate-700">{project.description}</p>
        </Card>
      )}
    </div>
  );
}

type Member = { id: string; role: "MEMBER" | "MANAGER"; user: { id: string; name: string; designation: string | null; department: { name: string } | null } };

export async function MembersTab({ projectId, members, manage }: { projectId: string; members: Member[]; manage: boolean }) {
  const people = manage
    ? await db.user.findMany({ where: { status: "ACTIVE", projectMembers: { none: { projectId } } }, orderBy: { name: "asc" }, select: { id: true, name: true } })
    : [];
  return (
    <Card title={`Members (${members.length})`}>
      <ul className="divide-y divide-cream-200 text-sm">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <Avatar name={m.user.name} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-bold text-ink">{m.user.name}</span>
              <span className="block truncate text-xs text-slate-500">{[m.user.designation, m.user.department?.name].filter(Boolean).join(" · ") || "—"}</span>
            </span>
            <Badge tone={m.role === "MANAGER" ? "brand" : "slate"}>{m.role === "MANAGER" ? "Manager" : "Member"}</Badge>
            {manage && (
              <InlineAction action={removeMember} hidden={{ projectId, userId: m.user.id }} variant="ghost" confirm={`Remove ${m.user.name} from this project?`}>
                Remove
              </InlineAction>
            )}
          </li>
        ))}
      </ul>
      {manage && people.length > 0 && (
        <form action={addMember} className="mt-4 flex flex-wrap gap-2 border-t border-cream-200 pt-4">
          <input type="hidden" name="projectId" value={projectId} />
          <select name="userId" className="input max-w-xs" aria-label="Person" required>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select name="role" className="input max-w-[180px]" aria-label="Role on project" defaultValue="MEMBER">
            <option value="MEMBER">Member</option>
            <option value="MANAGER">Manager</option>
          </select>
          <button className="rounded-full bg-brand-600 px-4 text-sm font-bold text-white hover:bg-brand-700">Add member</button>
        </form>
      )}
    </Card>
  );
}

export async function ExpensesTab({
  project,
  month,
  showFinance,
  manage,
  editEntryId,
}: {
  project: { id: string; billingType: BillingType; value: { toString(): string } };
  month: string;
  showFinance: boolean;
  manage: boolean;
  editEntryId?: string;
}) {
  if (!showFinance) return <EmptyState title="Project finances are private">Only the project&apos;s managers and operations managers can see income and expenses.</EmptyState>;
  const scoped = isMonthScoped(project.billingType);
  const { start, end } = monthRange(month);
  const entries = await db.projectFinanceEntry.findMany({
    where: { projectId: project.id, ...(scoped ? { date: { gte: start, lt: end } } : {}) },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    include: { createdBy: { select: { name: true } } },
  });
  const total = (kind: string) => entries.filter((e) => e.kind === kind).reduce((s, e) => s + Number(e.amount), 0);
  const today = todayUtc().toISOString().slice(0, 10);
  const here = (o: Record<string, string | undefined>) => withParams(`/projects/${project.id}`, { tab: "expenses", month }, o);
  return (
    <Card title={`Income and expenses · ${scoped ? monthLabel(month) : "whole project"}`}>
      {manage && (
        <div className="mb-4 border-b border-line-soft pb-4">
          <ProjectValueForm projectId={project.id} value={String(Number(project.value.toString()))} label={project.billingType === "RETAINER" ? "Value per month (₹)" : "Project value (₹)"} />
        </div>
      )}
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Other income" value={formatINR(total("OTHER_INCOME"))} />
        <Stat label="Direct expenses" value={formatINR(total("DIRECT_EXPENSE"))} />
        <Stat label="Ad-hoc expenses" value={formatINR(total("ADHOC_EXPENSE"))} />
      </div>
      {entries.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">Nothing recorded {scoped ? `in ${monthLabel(month)}` : "yet"}.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[600px] text-sm">
            <thead className="border-b border-cream-200 text-left text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="pr-3 font-medium">Type</th>
                <th className="pr-3 font-medium">Description</th>
                <th className="pr-3 font-medium">Added by</th>
                <th className="pr-3 text-right font-medium">Amount</th>
                {manage && <th />}
              </tr>
            </thead>
            <tbody className="divide-y divide-cream-200">
              {entries.map((e) =>
                manage && editEntryId === e.id ? (
                  <tr key={e.id}>
                    <td colSpan={6} className="py-2">
                      <FinanceEntryForm
                        projectId={project.id}
                        defaultDate={today}
                        month={month}
                        cancelHref={here({ entry: undefined })}
                        entry={{ id: e.id, kind: e.kind, date: e.date.toISOString().slice(0, 10), description: e.description, amount: String(Number(e.amount)) }}
                      />
                    </td>
                  </tr>
                ) : (
                <tr key={e.id}>
                  <td className="py-2 pr-3 whitespace-nowrap">{formatDate(e.date)}</td>
                  <td className="pr-3">
                    <Badge tone={e.kind === "OTHER_INCOME" ? "green" : "amber"}>{FINANCE_KIND_LABEL[e.kind]}</Badge>
                  </td>
                  <td className="pr-3 text-slate-700">{e.description}</td>
                  <td className="pr-3 text-slate-500">{e.createdBy.name}</td>
                  <td className={cx("pr-3 text-right font-bold tabular-nums", e.kind === "OTHER_INCOME" ? "text-emerald-700" : "text-ink")}>{formatINR(Number(e.amount))}</td>
                  {manage && (
                    <td className="text-right">
                      <span className="inline-flex items-center gap-1">
                        <Link href={here({ entry: e.id })} scroll={false} className="px-2 text-[13px] text-ink underline underline-offset-2">
                          Edit
                        </Link>
                        <InlineAction action={deleteFinanceEntry} hidden={{ id: e.id }} variant="ghost" confirm="Remove this entry?">
                          Remove
                        </InlineAction>
                      </span>
                    </td>
                  )}
                </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {scoped && <p className="mt-2 text-xs text-slate-500">Retainer: entries are shown for the month picked above.</p>}
      {manage && <FinanceEntryForm projectId={project.id} defaultDate={today} />}
    </Card>
  );
}

const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Invoices tab: copies of the invoices sent to the client, uploaded by its managers or the finance team, to keep and
 * track. Raising invoices stays outside BuildAtScaleOS. */
export async function InvoicesTab({ projectId, showFinance }: { projectId: string; showFinance: boolean }) {
  if (!showFinance) return <EmptyState title="Invoices are private">Only the project&apos;s managers and the finance team can see its invoices.</EmptyState>;
  const files = await db.projectFile.findMany({
    where: { projectId, kind: "INVOICE" },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, size: true, note: true, createdAt: true, uploadedBy: { select: { name: true } } },
  });
  return (
    <Card title="Invoices">
      <p className="-mt-1 mb-3 text-[13px] text-muted">Invoices go to the client directly. Upload a copy of each one here so they are kept with the project and easy to find.</p>
      {files.length === 0 ? (
        <p className="text-sm text-muted">No invoices uploaded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="py-2 pr-3 font-medium">File</th>
                <th className="pr-3 font-medium">Note</th>
                <th className="pr-3 font-medium">Uploaded</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {files.map((f) => (
                <tr key={f.id}>
                  <td className="py-2 pr-3">
                    <a href={`/projects/${projectId}/files/${f.id}`} target="_blank" rel="noopener" className="font-medium text-ink underline underline-offset-2">
                      {f.name}
                    </a>
                    <div className="text-xs text-muted">{fileSize(f.size)}</div>
                  </td>
                  <td className="pr-3 text-ink">{f.note ?? "—"}</td>
                  <td className="pr-3 whitespace-nowrap text-muted">
                    {formatDate(f.createdAt)} · {f.uploadedBy.name}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <a href={`/projects/${projectId}/files/${f.id}?download=1`} className="px-2 text-[13px] text-ink underline underline-offset-2">
                      Download
                    </a>
                    <InlineAction action={deleteProjectFile} hidden={{ id: f.id }} variant="ghost" confirm={`Remove ${f.name}?`}>
                      Remove
                    </InlineAction>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <InvoiceUploadForm projectId={projectId} />
    </Card>
  );
}
