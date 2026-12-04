import Link from "next/link";
import { notFound } from "next/navigation";
import { InlineAction } from "@/components/forms";
import { MonthPicker } from "@/components/month-picker";
import { Card, cx, Dot, LinkButton, PageHeader, Segmented, Tile } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { computeFinancials, formatINR, isMonthScoped } from "@/lib/finance";
import { formatPct, monthLabel } from "@/lib/format";
import { BILLING_LABEL } from "@/lib/labels";
import { completionPct, dueText, isOpen, PIPELINE_STATUS_LABEL, PIPELINE_STATUSES, sheetSla, dayIn, dateDay, type DueTone } from "@/lib/ops-metrics";
import { PORTFOLIO_STATUS_LABEL } from "@/lib/ops-portfolio";
import { TIME_ZONE } from "@/lib/org";
import { canManageProject, canSeeProjectFinance, canViewProject, loadFinanceTotals } from "@/lib/projects";
import { when } from "@/components/task-sections";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { archiveProject, restoreProject } from "../actions";
import { navParams, readNavigator } from "../navigator";
import { ExpensesTab, FINANCE_TABS, InvoicesTab, MembersTab, OverviewTab, PLACEHOLDER_TABS, PlaceholderTab, TAB_LABEL, TABS, TasksTab, type Tab } from "../workspace-tabs";
import { profitabilityEnabled } from "@/lib/deploy";
import { WorkstreamDialog, WorkstreamIntro } from "../workspace-forms";

// Project page (UI handoff: Project.html): breadcrumb, header with client chips, lead, dates and status; progress with
// Open / Overdue / On-time / Avg revisions and counts by stage; the task list (Open / Done) beside the client card and
// recent activity. The workspace below keeps finance, workstreams, members and the other tabs.

const DUE_TEXT: Record<DueTone, string> = { red: "text-bad", amber: "text-warn", ink: "text-ink", grey: "text-muted", green: "text-good" };
const DUE_DOT: Record<DueTone, string> = { red: "bg-bad", amber: "bg-warn", ink: "bg-ink", grey: "bg-subtle", green: "bg-good" };
const shortDay = (d: Date | null) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : null);

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await readParams(searchParams);
  if (!(await canViewProject(user, id))) notFound();
  const project = await db.project.findUnique({
    where: { id },
    include: {
      client: { select: { id: true, name: true, code: true, contacts: { select: { name: true }, orderBy: { createdAt: "asc" } } } },
      otherClients: { select: { client: { select: { id: true, name: true, code: true, contacts: { select: { name: true }, orderBy: { createdAt: "asc" } } } } } },
      members: {
        orderBy: [{ role: "desc" }, { user: { name: "asc" } }],
        include: { user: { select: { id: true, name: true, designation: true, department: { select: { name: true } } } } },
      },
      workstreams: { orderBy: { createdAt: "asc" }, include: { _count: { select: { tasks: true, members: true } } } },
      tasks: {
        orderBy: [{ deadline: { sort: "asc", nulls: "last" } }, { code: "asc" }],
        select: {
          id: true,
          code: true,
          title: true,
          status: true,
          deadline: true,
          deadlineTime: true,
          completedDate: true,
          assignedDate: true,
          firstSubmittedDate: true,
          firstSubmittedTime: true,
          revisionCount: true,
          assignee: { select: { name: true } },
          blockerType: { select: { name: true } },
        },
      },
    },
  });
  if (!project) notFound();

  const now = new Date();
  const today = dayIn(now, TIME_ZONE);
  const { month } = readNavigator(sp);
  // Profitability is off on the live task tracker (deploy.ts): no money card, no Expenses or Invoices tab.
  const profitability = profitabilityEnabled();
  const tabs = TABS.filter((t) => profitability || !FINANCE_TABS.includes(t));
  const tab: Tab = tabs.includes(sp.tab as Tab) ? (sp.tab as Tab) : "overview";
  const [manage, showFinance, events] = await Promise.all([
    canManageProject(user, id),
    canSeeProjectFinance(user, id),
    db.taskEvent.findMany({ where: { task: { projectId: id } }, orderBy: { createdAt: "desc" }, take: 6, include: { user: { select: { name: true } }, task: { select: { code: true } } } }),
  ]);
  const finance = showFinance && profitability ? computeFinancials({ value: Number(project.value), ...(await loadFinanceTotals(project, month)) }) : null;
  const lead = project.members.find((m) => m.role === "MANAGER")?.user.name;
  const memberOptions = project.members.map((m) => ({ id: m.user.id, name: m.user.name }));
  const clients = [project.client, ...project.otherClients.map((o) => o.client)];

  // Progress figures.
  const counted = project.tasks.filter((t) => t.status !== "DECLINED");
  const done = counted.filter((t) => t.status === "COMPLETED");
  const open = counted.filter((t) => t.status !== "COMPLETED");
  const pct = completionPct(project.tasks);
  const overdue = project.tasks.filter((t) => isOpen(t.status) && t.deadline && dateDay(t.deadline) < today).length;
  let onTime = 0;
  let late = 0;
  for (const t of project.tasks) {
    const sla = sheetSla(t, now, TIME_ZONE);
    if (sla === "ON_TIME") onTime++;
    if (sla === "LATE") late++;
  }
  const avgRevisions = done.length ? done.reduce((s, t) => s + t.revisionCount, 0) / done.length : null;
  const daysLeft = project.endDate ? Math.round((Date.parse(`${dateDay(project.endDate)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null;
  const byStage = PIPELINE_STATUSES.map((s) => ({ s, n: project.tasks.filter((t) => t.status === s).length })).filter((x) => x.n > 0);

  const listDone = sp.list === "done";
  const listed = listDone ? done : open;
  const here = (o: Record<string, string | undefined>) => withParams(`/projects/${id}`, { ...navParams(sp), tab: sp.tab, ws: sp.ws, list: sp.list }, o);
  const newTaskHref = withParams("/ops/pipeline", {}, { new: "1", projectId: id, month: "all", project: id, scope: "all" });

  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader
        crumbs={
          <>
            <Link href="/clients?tab=projects" className="underline underline-offset-2">
              Clients &amp; Projects
            </Link>{" "}
            › {project.name}
          </>
        }
        title={project.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {clients.map((c) => (
              <span key={c.id} className="rounded-full bg-sunken px-2.5 py-0.5 text-[13px] text-ink">
                {c.name}
              </span>
            ))}
            <span>
              Lead {lead ?? "not set"}
              {" · "}started {shortDay(project.startDate)}
              {project.endDate && ` · due ${shortDay(project.endDate)}`}
              {" · "}
              {PORTFOLIO_STATUS_LABEL[project.status]}
              {project.code && ` · ${project.code}`}
            </span>
          </span>
        }
        actions={
          <>
            {manage && (
              <LinkButton href={`/projects/${id}/edit`} variant="secondary">
                Edit project
              </LinkButton>
            )}
            <LinkButton href={newTaskHref}>+ Task in this project</LinkButton>
            {manage && (
              <details className="relative">
                <summary className="flex h-11 w-11 cursor-pointer list-none items-center justify-center rounded-[10px] border border-line text-lg text-ink hover:border-ink" aria-label="More actions">
                  ⋮
                </summary>
                <div className="absolute right-0 z-20 mt-1 w-56 rounded-xl border border-line bg-surface p-1.5 text-sm shadow-lg">
                  <Link href={`/ops/pipeline?project=${id}&month=all&scope=all`} className="block rounded-lg px-3 py-2 text-ink hover:bg-sunken">
                    Open in Tasks
                  </Link>
                  <div className="mt-1 border-t border-line-soft px-1 pt-1.5">
                    {project.status === "ARCHIVED" ? (
                      <InlineAction action={restoreProject} hidden={{ id }}>
                        Restore project
                      </InlineAction>
                    ) : (
                      <InlineAction action={archiveProject} hidden={{ id }} variant="danger" confirm={`Archive ${project.name}? It closes the project and hides it from the project lists. Its tasks, time and money are kept, and you can restore it.`}>
                        Archive project
                      </InlineAction>
                    )}
                  </div>
                </div>
              </details>
            )}
          </>
        }
      />

      <Card>
        <div className="flex flex-wrap items-baseline gap-3">
          <span className="font-display text-[44px] leading-none text-ink">{pct == null ? "—" : `${Math.round(pct)}%`}</span>
          <span className="text-sm text-muted">
            {done.length} of {counted.length} tasks done
            {daysLeft != null && project.status === "ACTIVE" && ` · ${daysLeft >= 0 ? `${daysLeft} days left` : `${-daysLeft} days past due`}`}
          </span>
        </div>
        <div className="mt-3 h-2 w-full rounded-full bg-sunken">
          <div className="h-2 rounded-full bg-ink" style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Open" value={open.length} />
          <Tile label="Overdue" value={overdue} tone={overdue ? "red" : undefined} />
          <Tile label="On-time" value={onTime + late ? `${Math.round((onTime / (onTime + late)) * 100)}%` : "—"} tone="amber" />
          <Tile label="Avg revisions" value={avgRevisions == null ? "—" : avgRevisions.toFixed(1)} />
        </div>
        {byStage.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-medium text-ink">By stage</span>
            {byStage.map(({ s, n }) => (
              <span key={s} className="rounded-full border border-line px-2.5 py-0.5 text-muted">
                {PIPELINE_STATUS_LABEL[s]} {n}
              </span>
            ))}
          </div>
        )}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card
          flush
          title="Tasks"
          actions={
            <div className="w-56">
              <Segmented
                items={[
                  { label: `Open · ${open.length}`, href: here({ list: undefined }), active: !listDone },
                  { label: `Done · ${done.length}`, href: here({ list: "done" }), active: listDone },
                ]}
              />
            </div>
          }
        >
          {listed.length === 0 ? (
            <p className="border-t border-line-soft px-5 py-6 text-sm text-muted">{listDone ? "Nothing done yet." : "No open tasks."}</p>
          ) : (
            <ul className="divide-y divide-line-soft border-t border-line-soft">
              {listed.map((t) => {
                const due = dueText({ ...t, blockerName: t.blockerType?.name }, now, TIME_ZONE);
                return (
                  <li key={t.id}>
                    <Link href={`/ops/pipeline?task=${t.code}&month=all&scope=all&project=${id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-selected/50">
                      <Dot className={DUE_DOT[due.tone]} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{t.title}</span>
                        <span className="block truncate text-xs text-muted">
                          {t.code} · {t.assignee.name} · {PIPELINE_STATUS_LABEL[t.status]}
                          {t.revisionCount > 0 && ` · Rev ${t.revisionCount}`}
                        </span>
                      </span>
                      <span className={cx("shrink-0 text-xs font-semibold", DUE_TEXT[due.tone])}>{due.label.startsWith("On track") || due.label.startsWith("Approaching") ? shortDay(t.deadline) : due.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="space-y-4">
          <Card title={clients.length > 1 ? "Clients" : "Client"}>
            <ul className="space-y-3">
              {clients.map((c) => (
                <li key={c.id} className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink text-[11px] font-semibold text-on-dark">{c.code ?? c.name.slice(0, 3).toUpperCase()}</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{c.name}</span>
                    <span className="block truncate text-xs text-muted">{c.contacts.map((x) => x.name).join(" · ") || "No contacts yet"}</span>
                  </span>
                </li>
              ))}
            </ul>
            {manage && (
              <Link href={`/projects/${id}/edit`} className="mt-3 inline-block text-[13px] text-ink underline underline-offset-2">
                Add another client to this project
              </Link>
            )}
          </Card>
          <Card title="Recent activity">
            {events.length === 0 ? (
              <p className="text-sm text-muted">Nothing yet.</p>
            ) : (
              <ul className="space-y-2.5 text-[13px]">
                {events.map((e) => (
                  <li key={e.id}>
                    <span className="font-medium text-ink">{e.user.name}</span>{" "}
                    <span className="text-muted">
                      {e.kind === "STATUS" && e.toStatus ? `moved ${e.task.code} to ${PIPELINE_STATUS_LABEL[e.toStatus]}` : `updated ${e.task.code}`} · {when(e.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {finance && (
        <Card
          title="Money"
          actions={
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-muted">{BILLING_LABEL[project.billingType]}</span>
              <MonthPicker month={month} hrefFor={(m) => here({ month: m })} />
            </div>
          }
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <Tile label={project.billingType === "RETAINER" ? "Value / month" : project.billingType === "PAY_AS_YOU_GO" ? "Value (estimate)" : "Project value"} value={<span className="text-[26px]">{formatINR(finance.value)}</span>} />
            <Tile label="Other income" value={<span className="text-[26px]">{formatINR(finance.otherIncome)}</span>} />
            <Tile label="Direct expenses" value={<span className="text-[26px]">{formatINR(finance.directExpenses)}</span>} />
            <Tile label="Ad-hoc expenses" value={<span className="text-[26px]">{formatINR(finance.adhocExpenses)}</span>} />
            <Tile label="Estimated profit" value={<span className="text-[26px]">{formatINR(finance.estimatedProfit)}</span>} hint={formatPct(finance.estimatedProfitPct)} tone={finance.estimatedProfit < 0 ? "red" : undefined} />
          </div>
          <p className="mt-2 text-xs text-muted">
            {isMonthScoped(project.billingType) ? `${monthLabel(month)} · ` : "Whole project · "}
            Estimated profit is before labour cost.
            {finance.value === 0 && manage && (
              <>
                {" "}
                <Link href={`/projects/${id}/edit`} className="text-ink underline">
                  Set the project value
                </Link>
              </>
            )}
          </p>
        </Card>
      )}

      <section className="overflow-hidden rounded-2xl bg-ink text-on-dark">
        <div className="flex flex-wrap items-center gap-4 px-5 py-4">
          <h3 className="text-[15px] font-semibold">Workstreams</h3>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm">
            {project.workstreams.length === 0 ? (
              <span className="text-on-dark-muted">No workstreams yet. Split this project into areas such as SEO or Paid Media.</span>
            ) : (
              <>
                <Link href={here({ ws: undefined })} className={cx("rounded-full border px-3 py-1", !sp.ws ? "border-on-dark text-on-dark" : "border-ink-700 text-on-dark-muted hover:text-on-dark")}>
                  All
                </Link>
                {project.workstreams.map((w) => (
                  <Link
                    key={w.id}
                    href={here({ ws: w.id, tab: "tasks" })}
                    title={w.description ?? undefined}
                    className={cx("rounded-full border px-3 py-1", sp.ws === w.id ? "border-on-dark text-on-dark" : "border-ink-700 text-on-dark-muted hover:text-on-dark")}
                  >
                    {w.name} <span className="text-xs opacity-70">· {w._count.tasks} tasks</span>
                  </Link>
                ))}
              </>
            )}
          </div>
          {manage && <WorkstreamDialog projectId={id} members={memberOptions} currentUserId={user.id} triggerClass="h-9 rounded-[10px] bg-on-dark px-4 text-sm font-medium text-ink hover:bg-white" />}
        </div>
      </section>

      <nav className="flex gap-1 overflow-x-auto rounded-2xl border border-line bg-surface p-1.5 text-sm" aria-label="Project sections">
        {tabs.map((t) => (
          <Link
            key={t}
            href={here({ tab: t === "overview" ? undefined : t })}
            aria-current={tab === t ? "page" : undefined}
            className={cx("rounded-[10px] px-4 py-2 whitespace-nowrap", tab === t ? "bg-ink font-medium text-on-dark" : "text-muted hover:text-ink", PLACEHOLDER_TABS[t] && tab !== t && "text-subtle")}
          >
            {TAB_LABEL[t]}
          </Link>
        ))}
      </nav>

      {tab === "overview" && (
        <>
          {manage && project.workstreams.length === 0 && (
            <WorkstreamIntro projectId={id}>
              <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface p-5 pr-12">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-semibold text-ink">Split this project into workstreams</div>
                  <p className="text-sm text-muted">Group tasks and people by area, such as SEO or Paid Media. Each workstream can be used to filter the project&apos;s tasks.</p>
                </div>
                <WorkstreamDialog projectId={id} members={memberOptions} currentUserId={user.id} trigger="+ Add workstream" />
              </div>
            </WorkstreamIntro>
          )}
          <OverviewTab project={project} month={month} />
        </>
      )}
      {tab === "tasks" && <TasksTab projectId={id} workstreams={project.workstreams} workstreamId={sp.ws} manage={manage} params={{ ...navParams(sp), tab: "tasks", ws: sp.ws }} />}
      {tab === "members" && <MembersTab projectId={id} members={project.members} manage={manage} />}
      {tab === "expenses" && <ExpensesTab project={project} month={month} showFinance={showFinance} manage={manage} editEntryId={sp.entry} />}
      {tab === "invoices" && <InvoicesTab projectId={id} showFinance={showFinance} />}
      {PLACEHOLDER_TABS[tab] && <PlaceholderTab tab={tab} />}
    </div>
  );
}
