import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { cx } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { monthLabel } from "@/lib/format";
import { insights, REVIEW_WAIT_TARGET_HOURS } from "@/lib/insights";
import { dayIn, PIPELINE_STATUS_LABEL } from "@/lib/ops-metrics";
import { ON_TIME_TARGET } from "@/lib/ops-overview";
import { monthOptions } from "@/lib/ops-pipeline";
import { TIME_ZONE } from "@/lib/org";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { loadWorkCalendar } from "@/lib/work-calendar";
import { FilterForm } from "../pipeline-forms";

// Pipeline insights (UI handoff: Insights.html): where work piles up and which stage is slowest. Month, Client and
// Team filters; four numbers; backlog by stage; average hours in each stage; oldest open work; workload per person.

const selectClass = "h-9 rounded-[10px] border border-line bg-field px-2.5 text-[13px] text-ink outline-none hover:border-ink focus:border-ink";
const STAGE_BAR: Partial<Record<string, string>> = { REJECTED: "bg-low", ON_HOLD: "bg-low" };

export default async function InsightsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePermission("ops.view");
  const params = await readParams(searchParams);
  const now = new Date();
  const live = dayIn(now, TIME_ZONE).slice(0, 7);
  const months = monthOptions(live).filter((m) => m.value <= live || m.value === "all");
  const month = params.month === "all" || months.some((m) => m.value === params.month) ? params.month! : live;
  const client = params.client || undefined;
  const team = params.team || undefined;

  const where: Prisma.TaskWhereInput[] = [];
  if (client) where.push({ project: { OR: [{ clientId: client }, { otherClients: { some: { clientId: client } } }] } });
  if (team) where.push({ assignee: { departmentId: team } });

  const [rows, clients, teams, people, cal] = await Promise.all([
    db.task.findMany({
      where: { AND: where },
      select: {
        id: true,
        code: true,
        title: true,
        status: true,
        deadline: true,
        deadlineTime: true,
        completedDate: true,
        assignedDate: true,
        startDate: true,
        firstSubmittedDate: true,
        firstSubmittedTime: true,
        revisionCount: true,
        assigneeId: true,
        reviewerId: true,
        assignedById: true,
        assignee: { select: { name: true } },
        project: { select: { client: { select: { name: true } } } },
        events: { where: { toStatus: { not: null } }, select: { createdAt: true, fromStatus: true, toStatus: true }, orderBy: { createdAt: "asc" } },
      },
    }),
    db.client.findMany({ where: { archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.department.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.user.findMany({ where: { status: "ACTIVE", ...(team ? { departmentId: team } : {}) }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    loadWorkCalendar(),
  ]);
  const data = insights(
    rows.map(({ assignee, project, ...t }) => ({ ...t, assigneeName: assignee.name, clientName: project.client.name })),
    month,
    now,
    TIME_ZONE,
    people,
    cal,
  );
  const taskHref = (o: Record<string, string | undefined>) => withParams("/ops/pipeline", {}, { scope: "all", month: "all", client, ...o });
  const backlogMax = Math.max(1, ...data.backlog.map((b) => b.count));
  const stageMax = Math.max(0.1, ...data.stageDays.map((s) => s.days));
  const loadMax = Math.max(8, ...data.load.map((p) => p.active));
  const monthName = month === "all" ? "all time" : month === live ? "this month" : monthLabel(month);

  const kpis = [
    { label: "Open tasks", value: String(data.openCount), note: `${data.inProgress} in progress`, tone: "ink", href: taskHref({ chip: "open" }) },
    {
      label: "Avg review wait",
      value: data.avgReviewWait == null ? "—" : `${data.avgReviewWait.toFixed(1)} h`,
      note: `working hours · target under ${REVIEW_WAIT_TARGET_HOURS} h`,
      tone: data.avgReviewWait != null && data.avgReviewWait > REVIEW_WAIT_TARGET_HOURS ? "red" : "ink",
      href: taskHref({ status: "PENDING_APPROVAL" }),
    },
    {
      label: "Revisions per task",
      value: data.revisionsPerTask == null ? "—" : data.revisionsPerTask.toFixed(1),
      note: `${data.rounds} round${data.rounds === 1 ? "" : "s"} on ${data.handedIn} task${data.handedIn === 1 ? "" : "s"}`,
      tone: (data.revisionsPerTask ?? 0) > 0.5 ? "amber" : "ink",
      href: taskHref({ status: "REJECTED" }),
    },
    {
      label: `On-time ${monthName}`,
      value: data.onTime == null ? "—" : `${Math.round(data.onTime)}%`,
      note: `target ${ON_TIME_TARGET}%`,
      tone: data.onTime != null && data.onTime < ON_TIME_TARGET ? "amber" : "ink",
      href: taskHref({ chip: "done", month: month === "all" ? "all" : month }),
    },
  ];

  return (
    <div className="mx-auto max-w-[1200px]">
      <nav aria-label="Breadcrumb" className="mb-2 text-[13px] text-muted">
        <Link href="/ops/pipeline" className="hover:text-ink">
          Tasks
        </Link>
        <span aria-hidden className="mx-1.5">
          ›
        </span>
        Pipeline insights
      </nav>
      <header className="mb-5 flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-[40px] leading-[1.05] tracking-tight text-ink">Pipeline insights</h1>
          <p className="mt-1 text-[13px] text-muted">Where work piles up and which stage is slowest. Updates live.</p>
        </div>
        <FilterForm action="/ops/pipeline/insights" className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Month
            <select name="month" defaultValue={month} className={selectClass}>
              {months.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.value === "all" ? "All time" : `${new Date(`${m.value}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}${m.value === live ? " (live)" : ""}`}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Client
            <select name="client" defaultValue={client ?? ""} className={selectClass}>
              <option value="">All clients</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Team
            <select name="team" defaultValue={team ?? ""} className={selectClass}>
              <option value="">Whole team</option>
              {teams.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </FilterForm>
      </header>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <Link key={k.label} href={k.href} className="rounded-2xl border border-line bg-surface px-5 py-4 hover:border-ink">
            <div className="text-[13px] text-muted">{k.label}</div>
            <div className={cx("font-display mt-2 text-[34px] leading-none", k.tone === "red" ? "text-bad" : k.tone === "amber" ? "text-warn" : "text-ink")}>{k.value}</div>
            <div className="mt-2 text-xs text-muted">{k.note}</div>
          </Link>
        ))}
      </div>

      <div className="mb-5 grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="bk-h" className="min-w-0 rounded-2xl border border-line bg-surface p-5">
          <h2 id="bk-h" className="mb-4 text-[22px] text-ink">
            Backlog by stage <span className="text-xs font-normal text-muted">· tasks sitting in each stage now</span>
          </h2>
          <div className="space-y-2.5">
            {data.backlog.map((b) => (
              <Link key={b.status} href={taskHref({ status: b.status })} className="grid grid-cols-[110px_minmax(0,1fr)_32px] items-center gap-3 rounded-lg py-0.5 hover:bg-selected">
                <span className="text-sm text-ink">{PIPELINE_STATUS_LABEL[b.status]}</span>
                <span className="h-2.5 rounded-full bg-sunken">
                  <span className={cx("block h-full rounded-full", STAGE_BAR[b.status] ?? "bg-ink")} style={{ width: `${(b.count / backlogMax) * 100}%` }} />
                </span>
                <span className="text-right text-sm font-semibold text-ink tabular-nums">{b.count}</span>
              </Link>
            ))}
          </div>
        </section>

        <section aria-labelledby="st-h" className="min-w-0 rounded-2xl border border-line bg-surface p-5">
          <h2 id="st-h" className="mb-4 text-[22px] text-ink">
            Average working hours in each stage <span className="text-xs font-normal text-muted">· tasks approved {monthName}</span>
          </h2>
          {data.stageDays.length === 0 ? (
            <p className="text-sm text-muted">No task was approved {monthName} yet.</p>
          ) : (
            <>
              <div className="space-y-2.5">
                {data.stageDays.map((s) => (
                  <div key={s.status} className="grid grid-cols-[110px_minmax(0,1fr)_48px] items-center gap-3">
                    <span className="text-sm text-ink">{PIPELINE_STATUS_LABEL[s.status]}</span>
                    <span className="h-2.5 rounded-full bg-sunken">
                      <span className={cx("block h-full rounded-full", s.status === data.slowest?.status ? "bg-ink" : "bg-subtle")} style={{ width: `${(s.days / stageMax) * 100}%` }} />
                    </span>
                    <span className="text-right text-sm font-semibold text-ink tabular-nums">{s.hours.toFixed(1)} h</span>
                  </div>
                ))}
              </div>
              {data.slowest && (
                <p className="mt-4 text-[13px] text-muted">
                  <b className="font-semibold text-ink">{PIPELINE_STATUS_LABEL[data.slowest.status]}</b> is the slowest stage, at {data.slowest.hours.toFixed(1)} working hours on average across {data.closedCount} approved task
                  {data.closedCount === 1 ? "" : "s"}.
                </p>
              )}
            </>
          )}
        </section>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="ag-h" className="min-w-0 rounded-2xl border border-line bg-surface">
          <h2 id="ag-h" className="px-5 pt-5 pb-3 text-[22px] text-ink">
            Oldest open work
          </h2>
          {data.oldest.length === 0 ? (
            <p className="px-5 pb-6 text-sm text-muted">No open work.</p>
          ) : (
            <ul>
              {data.oldest.map(({ task: t, daysOpen, overdue }) => (
                <li key={t.id}>
                  <Link href={`/ops/pipeline?task=${t.code}&month=all&scope=all`} className="flex items-center gap-3 border-t border-line-soft px-5 py-3 hover:bg-selected">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{t.title}</span>
                      <span className="block truncate text-xs text-muted">
                        {t.assigneeName} · {t.clientName} · {PIPELINE_STATUS_LABEL[t.status]}
                        {t.revisionCount > 0 && `, Rev ${t.revisionCount}`}
                      </span>
                    </span>
                    <span className={cx("shrink-0 text-xs font-semibold whitespace-nowrap", overdue ? "text-bad" : t.status === "ON_HOLD" || t.status === "REJECTED" ? "text-warn" : "text-ink")}>
                      {daysOpen} d open
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="ld-h" className="min-w-0 rounded-2xl border border-line bg-surface p-5">
          <h2 id="ld-h" className="mb-4 text-[22px] text-ink">
            Workload <span className="text-xs font-normal text-muted">· active tasks, healthy up to {data.healthyLoad}</span>
          </h2>
          {data.load.length === 0 ? (
            <p className="text-sm text-muted">Nobody has active work.</p>
          ) : (
            <div className="space-y-2.5">
              {data.load.map((p) => {
                const over = p.active > data.healthyLoad;
                return (
                  <Link key={p.id} href={taskHref({ assignee: p.id })} className="grid grid-cols-[110px_minmax(0,1fr)_32px] items-center gap-3 rounded-lg py-0.5 hover:bg-selected">
                    <span className="truncate text-sm text-ink">{p.name}</span>
                    <span className="relative h-2.5 rounded-full bg-sunken">
                      <span className={cx("block h-full rounded-full", over ? "bg-bad" : "bg-ink")} style={{ width: `${(p.active / loadMax) * 100}%` }} />
                      <span aria-hidden className="absolute -top-1 -bottom-1 border-l border-dashed border-muted" style={{ left: `${(data.healthyLoad / loadMax) * 100}%` }} />
                    </span>
                    <span className={cx("text-right text-sm font-semibold tabular-nums", over ? "text-bad" : "text-ink")}>{p.active}</span>
                  </Link>
                );
              })}
            </div>
          )}
          <p className="mt-4 text-xs text-muted">Dashed line = {data.healthyLoad} tasks. Above it, the workload score starts to drop.</p>
        </section>
      </div>
    </div>
  );
}
