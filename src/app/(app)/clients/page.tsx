import Link from "next/link";
import { InlineAction } from "@/components/forms";
import { Avatar, Badge, Card, cx, EmptyState, LinkButton, Modal, PageHeader, ProgressBar, TabLinks, Tile } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { completionPct, isPastDue, isVoid, isOpen, isOverdue, sheetSla, dayIn, dateDay } from "@/lib/ops-metrics";
import { TIME_ZONE } from "@/lib/org";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { draftedLabel, REPORT_STATUS_LABEL, SEND_LABEL, weekLabel } from "@/lib/client-report";
import { weekReports } from "@/lib/client-report-data";
import { createQuickProject, deleteClient, saveClient, setClientArchived } from "./actions";
import { ClientProjectForm } from "./client-form";

// Clients & Projects (UI handoff: Clients.html). Tabs for Clients and Projects; a searchable client list with the
// selected client's figures, projects and contacts; New client, New project and Edit client open as popups.
// Reports to approve lists this week's client reports (drafted Friday 6 PM, approved here, out Saturday 10:00 IST).

const PROJECT_STATUS: Record<string, { label: string; tone: "green" | "amber" | "slate" }> = {
  ACTIVE: { label: "Active", tone: "green" },
  ON_HOLD: { label: "On hold", tone: "amber" },
  COMPLETED: { label: "Completed", tone: "slate" },
  CANCELLED: { label: "Cancelled", tone: "slate" },
  ARCHIVED: { label: "Archived", tone: "slate" },
};
const shortDay = (d: Date | null) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const badge = (name: string, code: string | null) => code ?? name.replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase();

export default async function ClientsProjectsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const canClients = can(user, "clients.manage");
  const canProjects = can(user, "projects.manage");
  // Everyone can open this page: people without client or project rights see the Projects tab with the projects they
  // are on (review feedback: project members could not find their projects).
  const params = await readParams(searchParams);
  const showArchived = params.archived === "1";
  const tab = params.tab === "projects" || !canClients ? "projects" : params.tab === "reports" ? "reports" : "clients";
  const href = (o: Record<string, string | undefined>) => withParams("/clients", params, o);
  const now = new Date();
  const today = dayIn(now, TIME_ZONE);

  const [clients, projects, people] = await Promise.all([
    db.client.findMany({
      // Archived clients are listed only on request (live test, Dec 2026: test clients couldn't be put away).
      where: { archivedAt: showArchived && tab === "clients" ? { not: null } : null },
      orderBy: { name: "asc" },
      include: { accountLead: { select: { name: true } }, contacts: { orderBy: { createdAt: "asc" } }, _count: { select: { projects: true } } },
    }),
    db.project.findMany({
      where: {
        AND: [
          can(user, "projects.view_all") ? {} : { OR: [{ isPublic: true }, { members: { some: { userId: user.id } } }] },
          // Archived projects are put away: listed only on request.
          { status: showArchived ? "ARCHIVED" : { not: "ARCHIVED" } },
        ],
      },
      orderBy: [{ status: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        code: true,
        status: true,
        billingType: true,
        endDate: true,
        clientId: true,
        client: { select: { id: true, name: true } },
        otherClients: { select: { client: { select: { id: true, name: true } } } },
        members: { where: { role: "MANAGER" }, select: { user: { select: { name: true } } }, take: 1 },
        tasks: {
          select: { status: true, deadline: true, deadlineTime: true, completedDate: true, assignedDate: true, firstSubmittedDate: true, firstSubmittedTime: true, clientAction: true, blockerType: { select: { name: true } } },
        },
      },
    }),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  const week = canClients ? await weekReports(now) : null;
  const toApprove = week?.rows.filter((r) => r.report.status === "DRAFT").length ?? 0;
  const reportOf = (clientId: string) => week?.rows.find((r) => r.report.clientId === clientId);

  const projectRows = projects.map((p) => {
    const clientsOf = [p.client, ...p.otherClients.map((o) => o.client)];
    const waiting = p.tasks.filter((t) => t.status === "ON_HOLD" && (t.clientAction || /client/i.test(t.blockerType?.name ?? ""))).length;
    return { ...p, clientsOf, lead: p.members[0]?.user.name ?? "—", pct: completionPct(p.tasks), waiting };
  });
  const projectsOf = (clientId: string) => projectRows.filter((p) => p.clientsOf.some((c) => c.id === clientId));
  const clientStats = (clientId: string) => {
    const tasks = projectsOf(clientId).flatMap((p) => p.tasks);
    let onTime = 0;
    let late = 0;
    for (const t of tasks) {
      const sla = sheetSla(t, now, TIME_ZONE);
      if (sla === "ON_TIME") onTime++;
      if (sla === "LATE") late++;
    }
    return {
      open: tasks.filter((t) => t.status !== "COMPLETED" && !isVoid(t.status)).length,
      overdue: tasks.filter((t) => isOverdue(t, now, TIME_ZONE)).length,
      waiting: projectsOf(clientId).reduce((s, p) => s + p.waiting, 0),
      onTimeRate: onTime + late ? Math.round((onTime / (onTime + late)) * 100) : null,
      finished: onTime + late,
    };
  };

  const q = params.q?.trim().toLowerCase();
  const listed = q ? clients.filter((c) => c.name.toLowerCase().includes(q) || c.code?.toLowerCase().includes(q)) : clients;
  const selected = clients.find((c) => c.id === params.client) ?? listed[0];
  const closeHref = href({ new: undefined, edit: undefined });
  const editing = params.edit === "client" ? clients.find((c) => c.id === params.client) : undefined;

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        title="Clients & Projects"
        actions={
          <>
            {canClients && (
              <LinkButton href={href({ new: "client" })} variant="secondary" scroll={false}>
                New client
              </LinkButton>
            )}
            {canProjects && (
              <LinkButton href={href({ new: "project" })} variant="secondary" scroll={false}>
                New project
              </LinkButton>
            )}
            <LinkButton href="/ops/pipeline?new=1">+ New task</LinkButton>
          </>
        }
      />
      <TabLinks
        items={[
          ...(canClients ? [{ label: `Clients · ${clients.length}`, href: withParams("/clients", {}, {}), active: tab === "clients" }] : []),
          { label: `Projects · ${projectRows.length}`, href: withParams("/clients", {}, { tab: "projects" }), active: tab === "projects" },
          ...(canClients ? [{ label: "Reports to approve", href: withParams("/clients", {}, { tab: "reports" }), active: tab === "reports", count: toApprove }] : []),
        ]}
      />

      {params.error === "has-projects" && (
        <div role="alert" className="mb-4 rounded-[10px] bg-bad-tint px-3 py-2 text-sm text-bad">
          That client still has projects. Move or delete its projects first.
        </div>
      )}

      {tab === "reports" && week ? (
        <section aria-label="Reports to approve" className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="border-b border-line-soft px-5 py-4">
            <h2 className="text-[22px] text-ink">Weekly client reports · {weekLabel(week.week)}</h2>
            <p className="mt-1 text-[13px] text-muted">
              Drafted {draftedLabel(week.week)}. Approved reports go out {SEND_LABEL}. Nothing is sent without approval.
            </p>
          </div>
          {week.rows.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted">No client gets a report this week. Reports go to clients with an active project and reports switched on.</p>
          ) : (
            <ul>
              {week.rows.map(({ report: r, content }) => {
                const channel = [r.client.reportByWhatsapp && "WhatsApp", r.client.reportByEmail && "email"].filter(Boolean).join(" + ") || "No channel";
                const draft = r.status === "DRAFT";
                return (
                  <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t border-line-soft px-5 py-3.5 first:border-0 md:grid-cols-[minmax(0,2fr)_140px_120px_200px_auto]">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-ink">{r.client.name}</span>
                      <span className="block text-xs text-muted">
                        {content.done.length} done · {content.next.length} upcoming · {content.needs} action{content.needs === 1 ? "" : "s"}
                      </span>
                    </span>
                    <span className="hidden text-[13px] text-muted md:block">{channel}</span>
                    <span className="hidden text-[13px] text-muted md:block">{r.client.accountLead?.name ?? "No lead"}</span>
                    <span className={cx("hidden text-[13px] font-semibold md:block", draft ? "text-warn" : "text-good")}>{draft ? "Draft ready" : REPORT_STATUS_LABEL[r.status]}</span>
                    <LinkButton href={`/clients/reports/${r.id}`} variant={draft ? "primary" : "secondary"} size="sm">
                      {draft ? "Review" : "View"}
                    </LinkButton>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : tab === "clients" ? (
        clients.length === 0 && !showArchived ? (
          <EmptyState title="No clients yet">
            <div className="mt-3">
              <LinkButton href={href({ new: "client" })}>New client</LinkButton>
            </div>
          </EmptyState>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
            <section className="overflow-hidden rounded-2xl border border-line bg-surface">
              <form action="/clients" className="border-b border-line-soft p-3">
                <input name="q" defaultValue={params.q} placeholder="Search clients" aria-label="Search clients" className="h-10 w-full rounded-[10px] border border-line bg-sunken/60 px-3 text-sm outline-none focus:border-ink" />
              </form>
              <ul className="max-h-[70vh] divide-y divide-line-soft overflow-y-auto">
                {listed.map((c) => {
                  const stats = clientStats(c.id);
                  const active = selected?.id === c.id;
                  return (
                    <li key={c.id}>
                      <Link href={withParams("/clients", { q: params.q }, { client: c.id })} scroll={false} className={cx("flex items-center gap-3 px-4 py-3", active ? "bg-selected" : "hover:bg-selected/50")}>
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink text-[11px] font-semibold text-on-dark">{badge(c.name, c.code)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink">{c.name}</span>
                          <span className="block text-xs text-muted">
                            {projectsOf(c.id).length} {projectsOf(c.id).length === 1 ? "project" : "projects"} · {stats.open} open {stats.open === 1 ? "task" : "tasks"}
                          </span>
                        </span>
                        {stats.waiting > 0 && <span className="shrink-0 text-[11px] font-semibold text-warn">Needs client</span>}
                      </Link>
                    </li>
                  );
                })}
                {listed.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">No client matches.</li>}
              </ul>
              <Link href={withParams("/clients", {}, { archived: showArchived ? undefined : "1" })} className="block border-t border-line-soft px-4 py-3 text-[13px] text-muted underline-offset-2 hover:text-ink hover:underline">
                {showArchived ? "Back to current clients" : "Show archived clients"}
              </Link>
            </section>

            {selected && (
              <div className="min-w-0 space-y-4">
                {(() => {
                  const stats = clientStats(selected.id);
                  const channels = [selected.reportByWhatsapp && "WhatsApp", selected.reportByEmail && "email"].filter(Boolean).join(" and ");
                  const retainer = projectsOf(selected.id).some((p) => p.billingType === "RETAINER");
                  return (
                    <Card>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="text-[24px] leading-tight font-semibold text-ink">{selected.name}</h2>
                          <p className="mt-1 text-[13px] text-muted">
                            Account lead {selected.accountLead?.name ?? "not set"}
                            {retainer && " · Retainer"}
                            {" · "}
                            {selected.reportsPaused ? "Weekly report paused" : channels ? `Weekly report by ${channels}, Saturday 10:00 IST` : "No weekly report channel"}
                          </p>
                        </div>
                        <LinkButton href={withParams("/clients", { q: params.q }, { client: selected.id, edit: "client" })} variant="secondary" scroll={false}>
                          Edit client
                        </LinkButton>
                      </div>
                      <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
                        <Tile label="On-time rate" value={stats.onTimeRate == null ? "—" : `${stats.onTimeRate}%`} hint={`${stats.finished} delivered with a due date`} />
                        <Tile label="In flight" value={stats.open} hint="Open tasks" />
                        <Tile label="Overdue" value={stats.overdue} tone={stats.overdue ? "red" : undefined} />
                        <Tile label="Waiting on client" value={stats.waiting} tone={stats.waiting ? "amber" : undefined} />
                      </div>
                    </Card>
                  );
                })()}

                {(() => {
                  const rep = reportOf(selected.id);
                  if (!rep) return null;
                  const draft = rep.report.status === "DRAFT";
                  return (
                    <Link href={`/clients/reports/${rep.report.id}`} className="flex items-center gap-4 rounded-2xl border border-line bg-surface px-5 py-4 hover:border-ink">
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-ink">
                          Weekly report, {weekLabel(week!.week)}: {draft ? "draft ready" : REPORT_STATUS_LABEL[rep.report.status].toLowerCase()}
                        </span>
                        <span className="block text-xs text-muted">{draft ? "Needs your approval before Saturday 10:00 IST" : "Open to copy or undo"}</span>
                      </span>
                      <span className={cx("text-[13px] font-semibold", draft ? "text-warn" : "text-good")}>{draft ? "Review" : "View"}</span>
                    </Link>
                  );
                })()}

                <Card
                  flush
                  title="Projects"
                  actions={
                    canProjects && (
                      <LinkButton href={withParams("/clients", { q: params.q }, { client: selected.id, new: "project" })} variant="secondary" size="sm" scroll={false}>
                        Add project
                      </LinkButton>
                    )
                  }
                >
                  {projectsOf(selected.id).length === 0 ? (
                    <p className="border-t border-line-soft px-5 py-4 text-sm text-muted">No projects yet.</p>
                  ) : (
                    <ul className="divide-y divide-line-soft border-t border-line-soft">
                      {projectsOf(selected.id).map((p) => {
                        const shared = p.clientsOf.filter((c) => c.id !== selected.id);
                        return (
                          <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_90px_70px_150px] items-center gap-3 px-5 py-3 text-sm">
                            <span className="flex min-w-0 items-center gap-2">
                              <Link href={`/projects/${p.id}`} className="truncate font-medium text-ink hover:underline">
                                {p.name}
                              </Link>
                              {shared.length > 0 && <span className="shrink-0 rounded-full bg-sunken px-2 py-0.5 text-[11px] text-muted">shared with {shared.map((c) => c.name).join(", ")}</span>}
                            </span>
                            <span className="truncate text-muted">{p.lead}</span>
                            <span className={isPastDue(p, today) ? "font-medium text-bad" : "text-muted"}>
                              {shortDay(p.endDate)}
                              {isPastDue(p, today) && " · past due"}
                            </span>
                            <span className="flex items-center gap-2">
                              <ProgressBar pct={p.pct} />
                              <span className="w-9 shrink-0 text-right text-muted">{p.pct == null ? "—" : `${Math.round(p.pct)}%`}</span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>

                <Card title="Contacts">
                  {selected.contacts.length === 0 ? (
                    <p className="text-sm text-muted">No contacts yet. Add the people who should get the weekly report.</p>
                  ) : (
                    <ul className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
                      {selected.contacts.map((c) => (
                        <li key={c.id}>
                          <span className="font-medium text-ink">{c.name}</span>
                          <span className="text-muted">
                            {c.role && ` · ${c.role}`}
                            {[c.email && "email", c.whatsapp && "WhatsApp"].filter(Boolean).length > 0 && ` · ${[c.email && "email", c.whatsapp && "WhatsApp"].filter(Boolean).join(" + ")}`}
                            {c.getsReport && " · gets weekly report"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {selected.notes && <p className="mt-3 border-t border-line-soft pt-3 text-sm whitespace-pre-line text-muted">{selected.notes}</p>}
                </Card>
              </div>
            )}
          </div>
        )
      ) : (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          {projectRows.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-muted">{showArchived ? "No archived projects." : canProjects ? "No projects yet." : "You are not on any project yet. Projects you lead or are a member of show here."}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="border-b border-line text-left text-[13px] text-muted">
                  <tr>
                    <th className="px-5 py-3 font-normal">Project</th>
                    <th className="px-3 py-3 font-normal">Clients</th>
                    <th className="px-3 py-3 font-normal">Lead</th>
                    <th className="px-3 py-3 font-normal">Due</th>
                    <th className="px-3 py-3 font-normal">Status</th>
                    <th className="px-5 py-3 font-normal">Completion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {projectRows.map((p) => (
                    <tr key={p.id} className="hover:bg-selected/50">
                      <td className="px-5 py-3">
                        <Link href={`/projects/${p.id}`} className="font-medium text-ink hover:underline">
                          {p.name}
                        </Link>
                        {p.code && <div className="text-xs text-muted">{p.code}</div>}
                      </td>
                      <td className="px-3 py-3">
                        <span className="flex flex-wrap gap-1">
                          {p.clientsOf.map((c) => (
                            <span key={c.id} className="rounded-full bg-sunken px-2 py-0.5 text-xs text-ink">
                              {c.name}
                            </span>
                          ))}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="flex items-center gap-2">
                          {p.lead !== "—" && <Avatar name={p.lead} size="sm" />}
                          {p.lead}
                        </span>
                      </td>
                      <td className={cx("px-3 py-3", isPastDue(p, today) ? "font-medium text-bad" : "text-muted")}>{shortDay(p.endDate)}</td>
                      <td className="px-3 py-3">
                        {isPastDue(p, today) ? <Badge tone="red">Past due</Badge> : <Badge tone={PROJECT_STATUS[p.status]!.tone}>{PROJECT_STATUS[p.status]!.label}</Badge>}
                      </td>
                      <td className="px-5 py-3">
                        <span className="flex min-w-[150px] items-center gap-2">
                          <ProgressBar pct={p.pct} />
                          <span className="w-9 shrink-0 text-right text-muted">{p.pct == null ? "—" : `${Math.round(p.pct)}%`}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="border-t border-line-soft px-5 py-3 text-[13px] text-muted">
            Opening a project shows its project page; a new task from there pre-fills the project.{" "}
            <Link href={withParams("/clients", {}, { tab: "projects", archived: showArchived ? undefined : "1" })} className="text-ink underline underline-offset-2">
              {showArchived ? "Back to current projects" : "Show archived projects"}
            </Link>
          </p>
        </section>
      )}

      {((params.new === "client" && canClients) || (params.new === "project" && canProjects)) && (
        <Modal title={params.new === "client" ? "New client" : "New project"} closeHref={closeHref}>
          <ClientProjectForm
            startKind={params.new === "project" && canProjects ? "project" : "client"}
            kinds={[...(canClients ? ["client" as const] : []), ...(canProjects ? ["project" as const] : [])]}
            people={people}
            clients={clients.map((c) => ({ id: c.id, name: c.name }))}
            defaultClientId={params.client}
            currentUserId={user.id}
            saveClient={saveClient.bind(null, null)}
            saveProject={createQuickProject}
            closeHref={closeHref}
          />
        </Modal>
      )}
      {editing && canClients && (
        <Modal title="Edit client" closeHref={closeHref}>
          <ClientProjectForm
            startKind="client"
            kinds={["client"]}
            people={people}
            clients={[]}
            currentUserId={user.id}
            client={editing}
            saveClient={saveClient.bind(null, editing.id)}
            saveProject={createQuickProject}
            closeHref={closeHref}
          />
          {/* Outside the client form: forms cannot nest. */}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-4">
            <span className="text-xs text-muted">{editing.archivedAt ? "Archived: hidden from lists, pickers and weekly reports." : "Archive hides the client from lists, pickers and weekly reports. Nothing is deleted."}</span>
            <InlineAction action={setClientArchived} hidden={{ id: editing.id, archive: editing.archivedAt ? "0" : "1" }}>
              {editing.archivedAt ? "Bring back" : "Archive client"}
            </InlineAction>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            {editing._count.projects === 0 ? (
              <>
                <span className="text-xs text-muted">Deleting a client cannot be undone.</span>
                <InlineAction action={deleteClient} hidden={{ id: editing.id }} variant="danger" confirm={`Delete ${editing.name}? This cannot be undone.`}>
                  Delete client
                </InlineAction>
              </>
            ) : (
              <span className="text-xs text-muted">A client with projects cannot be deleted.</span>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
