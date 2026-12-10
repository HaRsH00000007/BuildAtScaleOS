import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { cx, Dot, LinkButton, ProgressBar, Segmented } from "@/components/ui";
import { can, requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { monthLabel } from "@/lib/format";
import { completionPct, isPastDue, VOID_STATUSES, dateDay, dayIn, dueText, isInReview, isOpen, isOverdue, PIPELINE_STATUS_LABEL, sheetSla, taskMonth, type DueTone } from "@/lib/ops-metrics";
import { monthOptions } from "@/lib/ops-pipeline";
import { ON_TIME_TARGET } from "@/lib/ops-overview";
import { TIME_ZONE } from "@/lib/org";
import { offToday, restoreReviewersAfterLeave } from "@/lib/leave";
import { monthScore, tierShort } from "@/lib/performance";
import { activeByPerson, liveMonth, loadReviewItems, loadScoreTasks, lockFinishedMonths, monthBoard, SCORE_TASK_SELECT } from "@/lib/performance-data";
import { FilterForm } from "../ops/pipeline/pipeline-forms";
import { InboxBell } from "@/components/mobile-nav";
import { unreadCount } from "@/lib/inbox";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { answerBy, dayValue, formatDue, formatInstant, shortDue } from "@/lib/deadline-agreement";
import { loadWorkCalendar } from "@/lib/work-calendar";
import { answerDateRequest, confirmDeadline, requestDate, stillWorking } from "../ops/pipeline/actions";
import { InlineAction } from "@/components/forms";
import { stuckTasks } from "@/lib/stuck-tasks";
import { DateDecision, DateQuestion } from "../ops/pipeline/deadline-forms";

// Home (UI handoff: Main.html). Just me / Everyone; Month, Client and Project filters; four key numbers; My day (or
// Team queue); At risk; the leaderboard (rank and score only); project health. Every row opens the task or project.

const DUE_TEXT: Record<DueTone, string> = { red: "text-bad", amber: "text-warn", ink: "text-ink", grey: "text-muted", green: "text-good" };
const DUE_DOT: Record<DueTone, string> = { red: "bg-bad", amber: "bg-warn", ink: "bg-ink", grey: "bg-subtle", green: "bg-good" };
const selectClass = "h-9 rounded-[10px] border border-line bg-field px-2.5 text-[13px] text-ink outline-none hover:border-ink focus:border-ink";
const WORKING = new Set(["IN_PROGRESS", "REJECTED", "PENDING_APPROVAL", "CLIENT_REVIEW"]);
const AT_RISK_DAYS = 3;

const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const pctText = (n: number | null) => (n == null ? "—" : `${Math.round(n)}%`);

function greeting(now: Date) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: TIME_ZONE }).format(now));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export default async function HomePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePermission("ops.view");
  const params = await readParams(searchParams);
  const now = new Date();
  const today = dayIn(now, TIME_ZONE);
  const live = liveMonth(now);
  const scope = params.scope === "all" ? "all" : "mine";
  const mine = scope === "mine";
  const months = monthOptions(live);
  const month = params.month === "all" || months.some((m) => m.value === params.month) ? params.month! : live;
  const client = params.client || undefined;
  const project = params.project || undefined;

  const filter: Prisma.TaskWhereInput[] = [{ status: { notIn: VOID_STATUSES } }];
  if (client) filter.push({ project: { OR: [{ clientId: client }, { otherClients: { some: { clientId: client } } }] } });
  if (project) filter.push({ projectId: project });

  const [tasks, allScoreTasks, people, clients, projects] = await Promise.all([
    db.task.findMany({
      where: { AND: filter },
      select: {
        ...SCORE_TASK_SELECT,
        id: true,
        code: true,
        title: true,
        priority: true,
        reviewerId: true,
        assignedById: true,
        projectId: true,
        project: { select: { name: true } },
        assignee: { select: { name: true } },
        blockerType: { select: { name: true } },
      },
    }),
    loadScoreTasks(),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.client.findMany({ where: { archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.project.findMany({
      where: {
        status: { in: ["ACTIVE", "ON_HOLD"] },
        // The same projects as Clients & Projects shows them (live test, Dec 2026: 6 on Home, 5 there).
        ...(can(user, "projects.view_all") ? {} : { OR: [{ isPublic: true }, { members: { some: { userId: user.id } } }] }),
        ...(client ? { OR: [{ clientId: client }, { otherClients: { some: { clientId: client } } }] } : {}),
      },
      orderBy: [{ endDate: { sort: "asc", nulls: "last" } }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        endDate: true,
        status: true,
        client: { select: { name: true } },
        members: { where: { role: "MANAGER" }, select: { user: { select: { name: true } } }, take: 1 },
      },
    }),
  ]);
  // Reviews held by a backup go back to people whose leave is over (no scheduled job), then who is off today.
  await restoreReviewersAfterLeave(now);
  const away = await offToday(now);
  // Finished months lock the first time anyone opens Home or My performance after they end.
  await lockFinishedMonths(
    people.map((p) => p.id),
    allScoreTasks,
    now,
  );

  const scoped = mine ? tasks.filter((t) => t.assigneeId === user.id) : tasks;
  // Work submitted to me for review (same rule as the Tasks "Waiting on me" chip): I'm the reviewer, or I assigned it and
  // nobody else reviews it. Shown on my Home so reviews are not missed (review feedback).
  const waitingOnMe = tasks.filter((t) => isInReview(t.status) && t.assigneeId !== user.id && (t.reviewerId === user.id || (!t.reviewerId && t.assignedById === user.id)));
  const waitingIds = new Set(waitingOnMe.map((t) => t.id));
  const inMonth = <T extends (typeof tasks)[number]>(t: T) => month === "all" || taskMonth(t, TIME_ZONE) === month;
  const overdue = (t: (typeof tasks)[number]) => isOverdue(t, now, TIME_ZONE);
  const onTimeRate = (list: typeof tasks) => {
    let on = 0;
    let late = 0;
    for (const t of list) {
      const s = sheetSla(t, now, TIME_ZONE);
      if (s === "ON_TIME") on++;
      if (s === "LATE") late++;
    }
    return on + late ? (on / (on + late)) * 100 : null;
  };
  const monthName = month === "all" ? "all time" : month === live ? "this month" : monthLabel(month);
  const tasksHref = (extra: Record<string, string | undefined>) => withParams("/ops/pipeline", {}, { scope: mine ? undefined : "all", month: "all", client, project, ...extra });

  const kpis = mine
    ? [
        { label: "My active work", value: scoped.filter((t) => WORKING.has(t.status)).length, note: "In progress or in review", href: tasksHref({}) },
        {
          label: "Reviews waiting on me",
          value: waitingOnMe.length,
          note: `Submitted to you · ${scoped.filter((t) => isInReview(t.status)).length} of yours in review`,
          href: tasksHref({ chip: "waiting" }),
          red: waitingOnMe.length > 0,
        },
        { label: "Overdue", value: scoped.filter(overdue).length, note: "Needs action today", href: tasksHref({ chip: "overdue" }), red: true },
        { label: "My on-time rate", value: pctText(onTimeRate(scoped.filter(inMonth))), note: `Target ${ON_TIME_TARGET}% · ${monthName}`, href: tasksHref({ chip: "done" }) },
      ]
    : [
        { label: "Active WIP", value: scoped.filter((t) => t.status === "IN_PROGRESS" || t.status === "REJECTED").length, note: "In execution across team", href: tasksHref({}) },
        { label: "Under review", value: scoped.filter((t) => isInReview(t.status)).length, note: "Awaiting QA or lead review", href: tasksHref({ status: "PENDING_APPROVAL" }) },
        { label: "Overdue", value: scoped.filter(overdue).length, note: "Requires escalation", href: tasksHref({ chip: "overdue" }), red: true },
        {
          label: "High-priority open",
          value: scoped.filter((t) => (t.priority === "HIGH" || t.priority === "URGENT") && t.status !== "COMPLETED").length,
          note: "Focus for standup",
          href: tasksHref({}),
        },
      ];

  const byDue = (a: (typeof tasks)[number], b: (typeof tasks)[number]) => (a.deadline?.getTime() ?? Infinity) - (b.deadline?.getTime() ?? Infinity) || a.code.localeCompare(b.code, undefined, { numeric: true });
  const queue = [...(mine ? waitingOnMe : []), ...scoped.filter((t) => (WORKING.has(t.status) || overdue(t)) && !waitingIds.has(t.id))].sort(byDue);
  const risk = scoped
    .filter((t) => isOpen(t.status) && t.deadline && daysFrom(today, dateDay(t.deadline)) <= AT_RISK_DAYS)
    .sort(byDue)
    .slice(0, 5)
    .map((t) => {
      const left = daysFrom(today, dateDay(t.deadline!));
      return { t, label: left < 0 ? `Overdue ${-left}d` : left === 0 ? "Due today" : `Due in ${left}d`, red: left < 0 };
    });

  // Leaderboard: past months come from their locked snapshots; a client or project filter scores just that work.
  const boardMonth = month === "all" ? live : month;
  const filtered = !!(client || project);
  const reviewItems = filtered ? await loadReviewItems(now) : null;
  const heldById = new Map(allScoreTasks.map((t) => [t.id, t.assigneeHours]));
  const board = filtered
    ? (() => {
        const active = activeByPerson(tasks);
        return people
          .map((p) => {
            const s = monthScore(
              tasks.filter((t) => t.assigneeId === p.id).map((t) => ({ ...t, assigneeHours: heldById.get(t.id) })),
              boardMonth,
              now,
              TIME_ZONE,
              boardMonth === live ? (active.get(p.id) ?? 0) : undefined,
              reviewItems?.get(p.id),
            );
            return s ? { userId: p.id, name: p.name, score: s.score, tier: s.tier } : null;
          })
          .filter((r): r is NonNullable<typeof r> => !!r)
          .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      })()
    : await monthBoard(people, allScoreTasks, boardMonth, now);
  const ranked = board.map((r, i, all) => ({ ...r, rank: all.findIndex((x) => x.score === r.score) + 1 }));
  const shownBoard = ranked.slice(0, 5);
  const meRow = ranked.find((r) => r.userId === user.id);
  if (meRow && !shownBoard.includes(meRow)) shownBoard.push(meRow);

  const projectRows = projects
    .filter((p) => !project || p.id === project)
    .map((p) => {
      const own = tasks.filter((t) => t.projectId === p.id);
      return { ...p, pct: completionPct(own), lead: p.members[0]?.user.name ?? "—" };
    })
    .slice(0, 6);
  const orgOnTime = onTimeRate(tasks.filter(inMonth));

  const first = user.name.split(/\s+/)[0];
  const dateLine = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: TIME_ZONE }).format(now);
  const here = { scope: mine ? undefined : "all", month: month === live ? undefined : month, client, project };

  return (
    <div className="mx-auto max-w-[1200px]">
      <header className="mb-5 flex flex-wrap items-end gap-3">
        <div className="mr-auto min-w-0">
          <div className="text-[13px] text-muted">{dateLine}</div>
          <h1 className="text-[40px] leading-[1.05] tracking-tight text-ink">
            {greeting(now)}, {first}
          </h1>
        </div>
        <div className="w-[220px]">
          <Segmented
            items={[
              { label: "Just me", href: withParams("/home", here, { scope: undefined }), active: mine },
              { label: "Everyone", href: withParams("/home", here, { scope: "all" }), active: !mine },
            ]}
          />
        </div>
        <form action="/ops/pipeline" className="flex h-10 items-center gap-2 rounded-full border border-line bg-field px-3.5 focus-within:border-ink">
          <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0 fill-none stroke-muted" strokeWidth={1.8}>
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input type="hidden" name="scope" value="all" />
          <input type="hidden" name="month" value="all" />
          <input name="q" aria-label="Search tasks" placeholder="Search tasks" className="w-40 bg-transparent text-sm text-ink outline-none placeholder:text-subtle" />
        </form>
        <span className="hidden md:block">
          <InboxBell unread={await unreadCount(user)} />
        </span>
        <LinkButton href="/ops/pipeline?new=1">+ New task</LinkButton>
      </header>

      <FilterForm action="/home" className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        {!mine && <input type="hidden" name="scope" value="all" />}
        <label className="flex items-center gap-1.5 text-[13px] text-muted">
          Month
          <select name="month" defaultValue={month} className={selectClass}>
            {months.map((m) => (
              <option key={m.value} value={m.value}>
                {m.value === "all" ? "All time" : monthLabel(m.value)}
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
          Project
          <select name="project" defaultValue={project ?? ""} className={selectClass}>
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <span className="hidden text-xs text-subtle md:inline">Numbers, queue and leaderboard update with these filters</span>
      </FilterForm>

      <ConfirmDates userId={user.id} today={today} />
      <StillOnThese userId={user.id} />

      <section aria-label="Key numbers" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <Link key={k.label} href={k.href} className="rounded-2xl border border-line bg-surface px-4 py-3 hover:border-ink md:px-5 md:py-4">
            <div className="text-[13px] text-muted">{k.label}</div>
            <div className={cx("font-display mt-2 text-[32px] leading-none md:text-[40px]", k.red && Number(k.value) > 0 ? "text-bad" : "text-ink")}>{k.value}</div>
            <div className="mt-2 text-xs text-muted">{k.note}</div>
          </Link>
        ))}
      </section>

      <div className="mb-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-labelledby="queue-h" className="min-w-0 rounded-2xl border border-line bg-surface">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line-soft px-5 py-4">
            <h2 id="queue-h" className="text-[22px] text-ink">
              {mine ? "My day" : "Team queue"}
            </h2>
            <span className="text-xs text-muted">{mine ? "In progress, in review, overdue or waiting on your review" : "In progress, in review or overdue"} · by due date</span>
            <Link href={tasksHref({})} className="ml-auto text-[13px] font-medium text-ink underline-offset-4 hover:underline">
              All tasks
            </Link>
          </div>
          {queue.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">{mine ? "Nothing on your desk right now." : "Nothing in progress or overdue."}</p>
          ) : (
            <ul>
              {queue.slice(0, 8).map((t) => {
                const due = dueText({ ...t, blockerName: t.blockerType?.name }, now, TIME_ZONE);
                return (
                  <li key={t.id} className="border-b border-line-soft last:border-0">
                    <Link href={`/ops/pipeline?task=${t.code}&month=all${mine ? "" : "&scope=all"}`} className="flex items-center gap-3 px-5 py-3 hover:bg-selected">
                      <Dot className={DUE_DOT[due.tone]} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{t.title}</span>
                        <span className="block truncate text-xs text-muted">
                          {t.code} · {t.project.name}
                        </span>
                      </span>
                      {t.revisionCount > 0 && <span className="shrink-0 rounded-full border border-line px-1.5 text-[11px] text-muted">Rev {t.revisionCount}</span>}
                      {mine && waitingIds.has(t.id) ? (
                        <span className="hidden w-24 shrink-0 text-xs font-semibold text-ink sm:block">Review it</span>
                      ) : (
                        <span className="hidden w-24 shrink-0 text-xs text-muted sm:block">{PIPELINE_STATUS_LABEL[t.status]}</span>
                      )}
                      <span className={cx("w-28 shrink-0 text-right text-xs font-semibold whitespace-nowrap", DUE_TEXT[due.tone])}>{due.label}</span>
                      {!mine && (
                        <span title={t.assignee.name} className="grid size-7 shrink-0 place-items-center rounded-full bg-sunken text-[11px] font-medium text-ink">
                          {t.assignee.name.charAt(0).toUpperCase()}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {queue.length > 8 && (
            <Link href={tasksHref({})} className="block border-t border-line-soft px-5 py-3 text-center text-[13px] text-muted hover:text-ink">
              {queue.length - 8} more in Tasks
            </Link>
          )}
        </section>

        <div className="min-w-0 space-y-5">
          <section aria-labelledby="risk-h" className="rounded-2xl border border-line bg-surface p-5">
            <div className="mb-3 flex items-baseline gap-3">
              <h2 id="risk-h" className="text-[22px] text-ink">
                At risk
              </h2>
              <span className="text-xs text-muted">overdue or due in {AT_RISK_DAYS} days</span>
            </div>
            {risk.length === 0 ? (
              <p className="text-sm text-muted">Nothing at risk.</p>
            ) : (
              <ul className="space-y-1">
                {risk.map(({ t, label, red }) => (
                  <li key={t.id}>
                    <Link href={`/ops/pipeline?task=${t.code}&month=all${mine ? "" : "&scope=all"}`} className="-mx-2 flex items-center gap-3 rounded-[10px] px-2 py-2 hover:bg-selected">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{t.title}</span>
                        <span className="block truncate text-xs text-muted">
                          {t.assignee.name} · {t.status === "ON_HOLD" ? (t.blockerType?.name ?? "Blocked") : PIPELINE_STATUS_LABEL[t.status]}
                        </span>
                      </span>
                      <span className={cx("shrink-0 text-xs font-semibold", red ? "text-bad" : "text-warn")}>{label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="lb-h" className="rounded-2xl border border-line bg-surface p-5">
            <div className="mb-3 flex items-baseline gap-3">
              <h2 id="lb-h" className="text-[22px] text-ink">
                Leaderboard
              </h2>
              <span className="text-xs text-muted">
                {new Date(`${boardMonth}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", timeZone: "UTC" })} · appraisal score
              </span>
            </div>
            {shownBoard.length === 0 ? (
              <p className="text-sm text-muted">No work due this month yet.</p>
            ) : (
              <ol className="space-y-1">
                {shownBoard.map((p) => (
                  <li key={p.userId} className={cx("flex items-center gap-3 rounded-[10px] px-2.5 py-2", p.userId === user.id && "bg-selected")}>
                    <span className="w-5 text-sm text-muted">{p.rank}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">
                        {p.name}
                        {p.userId === user.id ? " (you)" : ""}
                      </span>
                      <span className="block text-xs text-muted">{tierShort(p.tier)}</span>
                    </span>
                    <span className="font-display text-[22px] leading-none text-ink">{p.score.toFixed(1)}</span>
                  </li>
                ))}
              </ol>
            )}
            <Link href="/performance" className="mt-3 block text-[13px] font-medium text-ink underline-offset-4 hover:underline">
              See my breakdown and history
            </Link>
          </section>
        </div>
      </div>

      <section aria-labelledby="ph-h" className="rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line-soft px-5 py-4">
          <h2 id="ph-h" className="text-[22px] text-ink">
            Project health
          </h2>
          <span className="text-xs text-muted">
            Org on-time rate {orgOnTime == null ? "—" : `${orgOnTime.toFixed(1)}%`} · target {ON_TIME_TARGET}%
          </span>
          <Link href="/clients?tab=projects" className="ml-auto text-[13px] font-medium text-ink underline-offset-4 hover:underline">
            All projects
          </Link>
        </div>
        {projectRows.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted">No active projects.</p>
        ) : (
          <ul>
            {projectRows.map((p) => (
              <li key={p.id} className="border-b border-line-soft last:border-0">
                <Link href={`/projects/${p.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-selected sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_70px_140px_44px]">
                  <span className="truncate text-sm font-medium text-ink">{p.name}</span>
                  <span className="hidden truncate text-[13px] text-muted sm:block">{p.client.name}</span>
                  <span className="hidden truncate text-[13px] text-muted sm:block">{p.lead}</span>
                  <span className={cx("hidden text-[13px] sm:block", isPastDue(p, today) ? "font-medium text-bad" : "text-muted")}>
                    {p.endDate ? p.endDate.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "—"}
                    {isPastDue(p, today) && " · past due"}
                  </span>
                  <span className="hidden sm:block">
                    <ProgressBar pct={p.pct} />
                  </span>
                  <span className="text-right text-[13px] font-medium text-ink">{p.pct == null ? "—" : `${Math.round(p.pct)}%`}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {/* UI handoff (Dec 2026): Home ends with one small grey line, desktop only. Members see who is off today, never
          anyone's leave history; the main way in to Time off is each person's Profile. */}
      <p className="mt-6 hidden text-xs text-muted sm:block">
        {away.length ? `Off today: ${away.map((a) => a.name + (a.part ? ` (${a.part})` : "")).join(", ")}` : "Off today: nobody"}
        {" · "}
        <Link href="/leave" className="underline underline-offset-2 hover:text-ink">
          Time off or different hours
        </Link>
      </p>
    </div>
  );
}

/** Confirm dates (UI handoff, Main.html): deadlines waiting for my Yes, and dates my assignees asked for. */
/** Tasks in progress with nothing happening for two working days: one tap to say still on it, or mark it blocked. */
async function StillOnThese({ userId }: { userId: string }) {
  const stuck = await stuckTasks(await loadWorkCalendar(), userId);
  if (!stuck.length) return null;
  return (
    <section aria-labelledby="stuck-h" className="mb-5 overflow-hidden rounded-2xl border border-line bg-sunken/70">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 pt-4 pb-3">
        <h2 id="stuck-h" className="text-base font-semibold text-ink">
          Still working on {stuck.length === 1 ? "this" : "these"}, or blocked?
        </h2>
        <span className="text-[13px] text-muted">Nothing has happened for two working days</span>
      </div>
      {stuck.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-5 py-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <Link href={`/ops/pipeline?task=${t.code}&month=all`} className="truncate text-sm font-medium text-ink hover:underline">
              {t.title}
            </Link>
            <span className="text-xs text-muted">{t.project.name}</span>
          </span>
          <InlineAction action={stillWorking} hidden={{ id: t.id }}>
            Still on it
          </InlineAction>
          <LinkButton href={`/ops/pipeline?task=${t.code}&month=all&block=1`} variant="secondary" size="sm">
            Blocked
          </LinkButton>
        </div>
      ))}
    </section>
  );
}

async function ConfirmDates({ userId, today }: { userId: string; today: string }) {
  const select = {
    id: true,
    code: true,
    title: true,
    deadline: true,
    deadlineTime: true,
    dateAskedAt: true,
    assigneeId: true,
    assignedById: true,
    proposedDeadline: true,
    proposedTime: true,
    proposedReason: true,
    proposedAt: true,
    proposalMoreTime: true,
    assignee: { select: { name: true } },
    assignedBy: { select: { name: true } },
    project: { select: { name: true } },
  } as const;
  const [asks, requests] = await Promise.all([
    db.task.findMany({ where: { assigneeId: userId, dateAskedAt: { not: null }, dateAgreedAt: null, proposedAt: null, status: { notIn: ["COMPLETED", ...VOID_STATUSES] } }, select, orderBy: { deadline: "asc" }, take: 10 }),
    db.task.findMany({ where: { assignedById: userId, assigneeId: { not: userId }, proposedAt: { not: null }, status: { notIn: ["COMPLETED", ...VOID_STATUSES] } }, select, orderBy: { proposedAt: "asc" }, take: 10 }),
  ]);
  if (!asks.length && !requests.length) return null;
  const cal = await loadWorkCalendar();
  const sub = [asks.length ? `${asks.length} to confirm` : "", requests.length ? `${requests.length} ${requests.length === 1 ? "request" : "requests"} to answer` : ""].filter(Boolean).join(" · ");
  return (
    <section aria-labelledby="dates-h" className="mb-5 overflow-hidden rounded-2xl border border-line bg-sunken/70">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 pt-4 pb-3">
        <h2 id="dates-h" className="text-base font-semibold text-ink">
          Confirm dates
        </h2>
        <span className="text-[13px] text-muted">{sub} · one answer each</span>
      </div>
      {asks.map((t) => (
        <div key={t.id} className="flex flex-col gap-2 border-t border-line px-5 py-3">
          <Link href={`/ops/pipeline?task=${t.code}&month=all`} className="text-sm font-medium text-ink hover:underline">
            {t.title}
          </Link>
          <span className="text-xs text-muted">
            {t.assignedBy.name} assigned it · {t.project.name}
          </span>
          <DateQuestion
            id={t.id}
            due={formatDue(t.deadline, t.deadlineTime)}
            yesBy={formatInstant(answerBy(cal, t.assigneeId, t.dateAskedAt!), TIME_ZONE)}
            confirm={confirmDeadline}
            request={requestDate.bind(null, t.id, false)}
            creator={t.assignedBy.name}
            today={today}
            defaultDay={dayValue(t.deadline)}
          />
        </div>
      ))}
      {requests.map((t) => (
        <div key={t.id} className="flex flex-col gap-2 border-t border-line px-5 py-3">
          <Link href={`/ops/pipeline?task=${t.code}&month=all&scope=all`} className="text-sm font-medium text-ink hover:underline">
            {t.title}
          </Link>
          <DateDecision
            who={t.assignee.name}
            proposed={formatDue(t.proposedDeadline, t.proposedTime)}
            proposedShort={shortDue(t.proposedDeadline!)}
            current={formatDue(t.deadline, t.deadlineTime)}
            currentShort={t.deadline ? shortDue(t.deadline) : "no date"}
            reason={t.proposedReason}
            more={t.proposalMoreTime}
            autoBy={formatInstant(answerBy(cal, t.assignedById, t.proposedAt!), TIME_ZONE)}
            action={answerDateRequest.bind(null, t.id)}
          />
        </div>
      ))}
    </section>
  );
}
