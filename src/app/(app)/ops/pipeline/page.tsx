import Link from "next/link";
import type { ReactNode } from "react";
import { InlineAction } from "@/components/forms";
import { Avatar, Badge, cx, LinkButton, PageHeader, Stat } from "@/components/ui";
import { requirePermission, type CurrentUser } from "@/lib/auth";
import { listBlockerTypes } from "@/lib/blocker-types";
import { db } from "@/lib/db";
import { formatDate, formatHours, formatPct, monthLabel } from "@/lib/format";
import {
  commitmentVarianceDays,
  dateDay,
  dayIn,
  formatDayIn,
  formatDuration,
  formatHoursDecimal,
  formatTimeSlot,
  formatVariance,
  netTurnaroundHours,
  sheetSla,
  totalReviewWaitHours,
  TIME_SLOTS,
  PIPELINE_STATUS_LABEL,
  PIPELINE_STATUSES,
  PRIORITIES,
  PRIORITY_LABEL,
  pipelineSummary,
  SLA_LABEL,
  taskMonth,
  turnaroundHours,
  urgency,
  type Priority,
  type Sla,
} from "@/lib/ops-metrics";
import { monthOptions, PIPELINE_SORTS, pipelineWhere, readPipelineFilters } from "@/lib/ops-pipeline";
import { TIME_ZONE } from "@/lib/org";
import { isTaskAssigner } from "@/lib/task-access";
import { actionTarget, allowedActions, type TaskAction, type TaskStatus } from "@/lib/tasks";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { blockTask, moveTask, setCommitment, setDeadlineTime, setFirstSubmission, setPreviewLink, setTaskDates, setPriority, setReviewer, updateBlocker, updateNotes } from "./actions";
import { AutoSubmitDate, AutoSubmitSelect, BlockerForm, FilterForm, NotesForm, PreviewLinkCell } from "./pipeline-forms";

// Ops Tracker › Task Pipeline (plan v2: open to everyone with ops.view). The list shows what people scan and act on;
// the tracker sheet's other fields (dates, notes, KPIs) are in the task panel. Status changes run through the same
// workflow as My Tasks.

// Coloured chips for the Status and Priority columns (dropdown and read-only alike).
const STATUS_PILL: Record<TaskStatus, string> = {
  PIPELINE: "bg-red-100 text-red-700",
  IN_PROGRESS: "bg-blue-100 text-blue-700",
  PENDING_APPROVAL: "bg-violet-100 text-violet-700",
  COMPLETED: "bg-green-100 text-green-800",
  ON_HOLD: "bg-red-600 text-white",
  REJECTED: "bg-orange-100 text-orange-800",
  DECLINED: "bg-slate-200 text-slate-700",
};
const PRIORITY_PILL: Record<Priority, string> = { URGENT: "bg-red-600 text-white", HIGH: "bg-red-100 text-red-700", NORMAL: "bg-amber-100 text-amber-800", LOW: "bg-blue-100 text-blue-700" };
const pill = "inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";
const SLA_PILL: Partial<Record<Sla, string>> = { ON_TIME: "bg-green-100 text-green-800", OVERDUE: "bg-red-100 text-red-700", LATE: "bg-orange-100 text-orange-800" };
const SHEET_SLA_LABEL: Record<Sla, string> = { ...SLA_LABEL, ON_TIME: "On Time", LATE: "Late Completion" };
const ACTION_LABEL: Record<TaskAction, string> = { start: "Start", deny: "Decline", hold: "Block", resume: "Resume", complete: "Complete", approve: "Approve", reject: "Return", revert: "Reopen" };
const ACTION_HISTORY: Record<string, string> = { start: "Started", deny: "Declined", hold: "Blocked", resume: "Resumed", complete: "Completed", approve: "Approved", reject: "Returned for changes", revert: "Reopened", reassign: "Reassigned" };
const PRIMARY: TaskAction[] = ["start", "complete", "approve"];
const URGENCY_TEXT = { red: "text-red-600", amber: "text-amber-700", green: "text-slate-400", slate: "text-slate-400" };
const selectClass = "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 outline-none hover:border-slate-300 focus:border-brand-500";
const th = "px-3 py-2.5 first:pl-4 text-xs font-semibold tracking-wide whitespace-nowrap text-slate-400 uppercase";
const td = "px-3 py-3.5 first:pl-4 align-middle";

const taskInclude = {
  project: { select: { id: true, name: true, client: { select: { id: true, name: true } } } },
  assignee: { select: { id: true, name: true } },
  reviewer: { select: { id: true, name: true } },
  blockerType: { select: { id: true, name: true } },
} as const;

/** Status chip; a dropdown of the statuses this user may move the task to next. Blocked opens the reason form first. */
function StatusSelect({ id, code, status, actions, blockHref }: { id: string; code: string; status: TaskStatus; actions: TaskAction[]; blockHref: string }) {
  if (!actions.length) return <span className={cx(pill, STATUS_PILL[status])}>{PIPELINE_STATUS_LABEL[status]}</span>;
  const tones: Record<string, string> = { "": STATUS_PILL[status] };
  for (const a of actions) tones[a] = STATUS_PILL[actionTarget(a)];
  return (
    <AutoSubmitSelect
      key={status} // fresh dropdown once the move lands
      action={moveTask}
      hidden={{ id }}
      name="action"
      value=""
      label={`Status of ${code}`}
      options={[{ value: "", label: PIPELINE_STATUS_LABEL[status] }, ...actions.map((a) => ({ value: a, label: PIPELINE_STATUS_LABEL[actionTarget(a)] }))]}
      tones={tones}
      links={actions.includes("hold") ? { hold: blockHref } : undefined}
    />
  );
}

// Half-hour time slots, or blank.
const TIME_OPTIONS = [{ value: "", label: "—" }, ...TIME_SLOTS.map((s) => ({ value: s, label: formatTimeSlot(s) }))];
const TIME_TONES = Object.fromEntries(TIME_OPTIONS.map((o) => [o.value, "bg-slate-100 text-slate-700"]));

function TimeSelect({ action, id, name, value, label }: { action: (formData: FormData) => Promise<void>; id: string; name: string; value: string | null; label: string }) {
  return <AutoSubmitSelect action={action} hidden={{ id }} name={name} value={value ?? ""} label={label} options={TIME_OPTIONS} tones={TIME_TONES} />;
}

/** A summary tile above the list; with `href` it also filters the list. */
function SummaryCard({ label, value, hint, href, active, tone }: { label: string; value: ReactNode; hint?: string; href?: string; active?: boolean; tone?: "red" }) {
  const body = (
    <>
      <div className="text-sm text-slate-500">{label}</div>
      <div className={cx("font-display mt-1 text-3xl font-bold tracking-tight", tone === "red" ? "text-red-600" : "text-ink")}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-400">{hint}</div>}
    </>
  );
  const box = cx("block rounded-2xl border bg-white p-4 shadow-sm transition", active ? "border-brand-500 ring-1 ring-brand-500" : "border-cream-200");
  return href ? (
    <Link href={href} className={cx(box, !active && "hover:border-slate-300 hover:shadow")}>
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}

async function rightsFor(user: CurrentUser, t: { status: TaskStatus; assigneeId: string; assignedById: string; projectId: string }) {
  const ctx = { isAssignee: t.assigneeId === user.id, isAssigner: await isTaskAssigner(user, t) };
  return { ...ctx, actions: allowedActions(t.status, ctx) };
}

// Deadlines are calendar dates stored at UTC midnight, so they are read back in UTC.
const shortDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export default async function TaskPipelinePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePermission("ops.view");
  const params = await readParams(searchParams);
  const f = readPipelineFilters(params);
  const href = (o: Record<string, string | undefined>) => withParams("/ops/pipeline", params, o);
  const now = new Date();

  const [tasks, chipBase, clients, projects, people, blockerTypes] = await Promise.all([
    db.task.findMany({
      where: pipelineWhere(f),
      orderBy: PIPELINE_SORTS[f.sort]!.orderBy,
      include: taskInclude,
    }),
    db.task.findMany({ where: pipelineWhere(f, { withStatus: false }), select: { status: true, deadline: true, completedDate: true, assignedDate: true } }),
    db.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.project.findMany({ where: f.client ? { clientId: f.client } : {}, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    listBlockerTypes(),
  ]);
  const summary = pipelineSummary(chipBase, now, TIME_ZONE);
  const rights = new Map(await Promise.all(tasks.map(async (t) => [t.id, await rightsFor(user, t)] as const)));

  const tab = (label: string, count: number, o: Record<string, string | undefined>, active: boolean, tone?: "red") => (
    <Link
      key={label}
      href={href({ ...o, task: undefined, block: undefined })}
      aria-current={active ? "page" : undefined}
      className={cx("-mb-px flex items-center gap-1.5 border-b-2 px-3 py-3 text-sm whitespace-nowrap", active ? "border-brand-600 font-semibold text-brand-700" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800")}
    >
      {label}
      <span className={cx("rounded-full px-1.5 text-xs font-medium", active ? "bg-brand-100 text-brand-700" : tone === "red" && count > 0 ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-500")}>{count}</span>
    </Link>
  );
  const sortHeader = (key: string, label: string) => (
    <Link href={href({ sort: key === "due" ? undefined : key, task: undefined })} className={cx("hover:text-slate-700", f.sort === key && "text-slate-700")}>
      {label}
      {f.sort === key ? " ↓" : ""}
    </Link>
  );
  const filtersActive = !!(f.q || f.client || f.project || f.assignee || f.priority || f.blocker || f.reviewer);
  const finished = summary.onTime + summary.late;

  return (
    <div>
      <PageHeader
        title="Task Pipeline"
        subtitle="Track every task from brief to delivery."
        actions={
          <>
            <a href={withParams("/ops/pipeline/export", params, { task: undefined, block: undefined })} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50">
              Export
            </a>
            <LinkButton href="/my-tasks/new">+ New task</LinkButton>
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <SummaryCard label="Active tasks" value={summary.total - summary.byStatus.COMPLETED - summary.byStatus.DECLINED} hint={`${summary.total} in total`} />
        <SummaryCard label="Under review" value={summary.byStatus.PENDING_APPROVAL} hint="Waiting for approval" href={href({ status: "PENDING_APPROVAL", overdue: undefined, task: undefined })} active={f.status === "PENDING_APPROVAL"} />
        <SummaryCard label="Overdue" value={summary.overdueOpen} hint="Past the deadline" href={href({ overdue: "1", status: undefined, task: undefined })} active={f.overdue} tone={summary.overdueOpen > 0 ? "red" : undefined} />
        <SummaryCard label="Blocked" value={summary.byStatus.ON_HOLD} hint="Need attention" href={href({ status: "ON_HOLD", overdue: undefined, task: undefined })} active={f.status === "ON_HOLD"} />
        <SummaryCard label="On-time rate" value={formatPct(summary.onTimeRate)} hint={`${summary.onTime} of ${finished} delivered`} />
      </div>

      <section className="rounded-2xl border border-cream-200 bg-white shadow-sm">
        <div className="flex overflow-x-auto border-b border-slate-200 px-2">
          {tab("All", summary.total, { status: undefined, overdue: undefined }, !f.status && !f.overdue)}
          {PIPELINE_STATUSES.map((s) => tab(PIPELINE_STATUS_LABEL[s], summary.byStatus[s], { status: s, overdue: undefined }, f.status === s))}
          {tab("Overdue", summary.overdueOpen, { overdue: "1", status: undefined }, f.overdue, "red")}
        </div>

        <FilterForm>
          <div className="relative">
            <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 fill-none stroke-slate-400 stroke-2">
              <circle cx="9" cy="9" r="6" />
              <path d="m14 14 4 4" strokeLinecap="round" />
            </svg>
            <input name="q" defaultValue={f.q} placeholder="Search tasks…" aria-label="Search tasks" className={cx(selectClass, "w-52 pl-8")} />
          </div>
          <select name="month" defaultValue={f.month} className={selectClass} aria-label="Month">
            {monthOptions().map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
          <select name="client" defaultValue={f.client ?? ""} className={selectClass} aria-label="Client">
            <option value="">All clients</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select name="project" defaultValue={f.project ?? ""} className={selectClass} aria-label="Project">
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select name="assignee" defaultValue={f.assignee ?? ""} className={selectClass} aria-label="Assignee">
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select name="priority" defaultValue={f.priority ?? ""} className={selectClass} aria-label="Priority">
            <option value="">Any priority</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
          <select name="blocker" defaultValue={f.blocker ?? ""} className={selectClass} aria-label="Blocker">
            <option value="">Any blocker</option>
            {blockerTypes.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          {f.status && <input type="hidden" name="status" value={f.status} />}
          {f.overdue && <input type="hidden" name="overdue" value="1" />}
          {f.sort !== "due" && <input type="hidden" name="sort" value={f.sort} />}
          <button className="sr-only">Apply filters</button>
          {filtersActive && (
            <Link href={withParams("/ops/pipeline", { month: params.month }, {})} className="text-sm text-brand-700 hover:underline">
              Clear filters
            </Link>
          )}
        </FilterForm>

        {tasks.length === 0 ? (
          <div className="border-t border-slate-100 px-6 py-16 text-center">
            <p className="font-medium text-slate-700">No tasks match these filters</p>
            <p className="mt-1 text-sm text-slate-500">Try another month or clear the filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="border-y border-slate-100 bg-slate-50/60 text-left">
                <tr>
                  <th className={th}>{sortHeader("code", "Task")}</th>
                  <th className={th}>{sortHeader("assignee", "Assignee")}</th>
                  <th className={th}>{sortHeader("status", "Status")}</th>
                  <th className={th}>{sortHeader("priority", "Priority")}</th>
                  <th className={th}>{sortHeader("due", "Due")}</th>
                  <th className={th}>Preview</th>
                  <th className={th}>Delivery</th>
                  <th className={th}>
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tasks.map((t) => {
                  const r = rights.get(t.id)!;
                  const sla = sheetSla(t, now, TIME_ZONE);
                  const urg = urgency(t, now, TIME_ZONE);
                  const open = href({ task: t.id, block: undefined });
                  return (
                    <tr key={t.id} className={cx("transition-colors hover:bg-slate-50/70", params.task === t.id && "bg-brand-50/60")}>
                      <td className={cx(td, "max-w-[230px] xl:max-w-[340px]")}>
                        <Link href={open} scroll={false} className="block truncate font-semibold text-ink hover:text-brand-700" title={t.title}>
                          {t.title}
                        </Link>
                        <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-slate-500" title={`${t.project.name} · ${t.project.client.name}`}>
                          <span className="font-mono text-slate-400">{t.code}</span>
                          <span aria-hidden>·</span>
                          <span className="truncate">
                            {t.project.name} · {t.project.client.name}
                          </span>
                          {t.notes && (
                            <span title={t.notes} className="shrink-0 rounded bg-slate-100 px-1 text-[10px] font-medium text-slate-500">
                              Note
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={td}>
                        <span className="flex items-center gap-2 whitespace-nowrap text-slate-700">
                          <Avatar name={t.assignee.name} size="sm" /> {t.assignee.name}
                        </span>
                      </td>
                      <td className={cx(td, "whitespace-nowrap")}>
                        <StatusSelect id={t.id} code={t.code} status={t.status} actions={r.actions} blockHref={href({ task: t.id, block: "1" })} />
                      </td>
                      <td className={td}>
                        {r.isAssigner ? (
                          <AutoSubmitSelect action={setPriority} hidden={{ id: t.id }} name="priority" value={t.priority} label={`Priority of ${t.code}`} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))} tones={PRIORITY_PILL} />
                        ) : (
                          <span className={cx(pill, PRIORITY_PILL[t.priority])}>{PRIORITY_LABEL[t.priority]}</span>
                        )}
                      </td>
                      <td className={cx(td, "whitespace-nowrap")}>
                        {t.deadline ? (
                          <>
                            <div className="text-slate-700">
                              {shortDay(t.deadline)}
                              {t.deadlineTime && <span className="text-slate-400"> · {formatTimeSlot(t.deadlineTime)}</span>}
                            </div>
                            {urg && urg.label !== "On track" && <div className={cx("mt-0.5 text-xs font-medium", URGENCY_TEXT[urg.tone])}>{urg.label}</div>}
                          </>
                        ) : (
                          <span className="text-slate-400">No deadline</span>
                        )}
                      </td>
                      <td className={cx(td, "whitespace-nowrap")}>
                        <PreviewLinkCell key={t.previewLink ?? ""} action={setPreviewLink.bind(null, t.id)} link={t.previewLink} canEdit={r.isAssignee || r.isAssigner || t.reviewerId === user.id} taskLabel={`${t.code} · ${t.title}`} />
                      </td>
                      <td className={cx(td, "whitespace-nowrap")}>{SLA_PILL[sla] ? <span className={cx(pill, SLA_PILL[sla])}>{SHEET_SLA_LABEL[sla]}</span> : <span className="text-xs text-slate-400">{SHEET_SLA_LABEL[sla]}</span>}</td>
                      <td className={cx(td, "w-10 pl-0 text-right")}>
                        <Link href={open} scroll={false} aria-label={`Open ${t.code}`} className="inline-flex size-7 items-center justify-center rounded-full text-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                          ›
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-400">
          {tasks.length} {tasks.length === 1 ? "task" : "tasks"} · {f.month === "all" ? "all months" : monthLabel(f.month)} · times in IST
        </p>
      </section>

      {params.task && <TaskDrawer user={user} taskId={params.task} blockMode={params.block === "1"} closeHref={href({ task: undefined, block: undefined })} people={people} blockerTypes={blockerTypes} />}
    </div>
  );
}

async function TaskDrawer({
  user,
  taskId,
  blockMode,
  closeHref,
  people,
  blockerTypes,
}: {
  user: CurrentUser;
  taskId: string;
  blockMode: boolean;
  closeHref: string;
  people: { id: string; name: string }[];
  blockerTypes: { id: string; name: string }[];
}) {
  const t = await db.task.findUnique({
    where: { id: taskId },
    include: {
      ...taskInclude,
      assignedBy: { select: { name: true } },
      taskType: { select: { name: true } },
      timeEntries: { select: { hours: true } },
      events: { orderBy: { createdAt: "desc" }, take: 50, include: { user: { select: { name: true } } } },
    },
  });
  if (!t) return null;
  const now = new Date();
  const r = await rightsFor(user, t);
  const urg = urgency(t, now, TIME_ZONE);
  const sla = sheetSla(t, now, TIME_ZONE);
  const logged = t.timeEntries.reduce((s, e) => s + Number(e.hours), 0);
  const wait = totalReviewWaitHours(t.events, now); // the panel loads the latest 50 events, plenty for a task's review rounds
  const variance = commitmentVarianceDays(t, TIME_ZONE);
  const canEditBlocker = t.status === "ON_HOLD" && (r.isAssignee || r.isAssigner);
  const canEditNotes = r.isAssignee || r.isAssigner || t.reviewerId === user.id;
  const canCommit = r.isAssignee || r.isAssigner;
  const blocking = blockMode && r.actions.includes("hold"); // the block form replaces the buttons until submitted
  const fact = (label: string, value: ReactNode) => (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-800">{value}</dd>
    </div>
  );
  const heading = (text: string) => <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-400 uppercase">{text}</h3>;
  const scheduleRow = (label: string, date: ReactNode, time?: ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="text-sm text-slate-600">{label}</span>
      <span className="flex items-center gap-2 text-sm text-slate-700">
        {date}
        {time}
      </span>
    </div>
  );
  const when = (d: Date) => d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <Link href={closeHref} className="absolute inset-0 bg-slate-900/30" aria-label="Close task details" scroll={false} />
      <aside className="relative z-10 h-full w-full max-w-xl overflow-y-auto bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-xs text-slate-500">{t.code}</div>
            <h2 className="text-xl font-bold text-ink">{t.title}</h2>
            <div className="text-sm text-slate-500">
              {t.project.name} · {t.project.client.name}
              {t.taskType && ` · ${t.taskType.name}`}
            </div>
          </div>
          <Link href={closeHref} scroll={false} className="text-2xl leading-none text-slate-400 hover:text-slate-700" aria-label="Close">
            ×
          </Link>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className={cx(pill, STATUS_PILL[t.status])}>{PIPELINE_STATUS_LABEL[t.status]}</span>
          <span className={cx(pill, PRIORITY_PILL[t.priority])}>{PRIORITY_LABEL[t.priority]} priority</span>
          {urg && <Badge tone={urg.tone}>{urg.label}</Badge>}
          {!urg && (sla === "ON_TIME" || sla === "LATE") && <Badge tone={sla === "ON_TIME" ? "green" : "amber"}>{sla === "ON_TIME" ? "Delivered on time" : "Late completion"}</Badge>}
        </div>
        {t.description && <p className="mt-3 text-sm whitespace-pre-line text-slate-700">{t.description}</p>}

        {r.actions.length > 0 && !blocking && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {r.actions.map((a) =>
              a === "hold" ? (
                <LinkButton key={a} href={`${closeHref}${closeHref.includes("?") ? "&" : "?"}task=${t.id}&block=1`} variant="secondary" size="sm">
                  {ACTION_LABEL[a]}
                </LinkButton>
              ) : (
                <InlineAction key={a} action={moveTask} hidden={{ id: t.id, action: a }} variant={PRIMARY.includes(a) ? "primary" : "secondary"}>
                  {ACTION_LABEL[a]}
                </InlineAction>
              ),
            )}
          </div>
        )}

        {blocking && (
          <section className="mt-4 rounded-xl border border-rose-200 bg-rose-50/40 p-3">
            <h3 className="mb-2 text-sm font-semibold text-slate-800">Block this task</h3>
            <BlockerForm action={blockTask.bind(null, t.id)} blockerTypes={blockerTypes} submitLabel="Block task" />
          </section>
        )}

        {t.status === "ON_HOLD" && (
          <section className="mt-4 rounded-xl border border-slate-200 p-3">
            <h3 className="mb-1 text-sm font-semibold text-slate-800">Blocker</h3>
            {canEditBlocker ? (
              <BlockerForm
                key={t.blockerTypeId} // remount after a save so the select shows the saved (possibly new) reason
                action={updateBlocker.bind(null, t.id)}
                blockerTypes={blockerTypes}
                initial={{ blockerTypeId: t.blockerTypeId, blockerNote: t.blockerNote, clientAction: t.clientAction }}
                submitLabel="Save blocker"
              />
            ) : (
              <dl className="space-y-1 text-sm">
                {fact("Why", t.blockerType?.name ?? "No reason given")}
                {t.blockerNote && fact("Note", t.blockerNote)}
                {t.clientAction && fact("Client must", t.clientAction)}
              </dl>
            )}
          </section>
        )}

        <section className="mt-6">
          {heading("Delivery")}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="Net turnaround" value={formatHoursDecimal(netTurnaroundHours(t, TIME_ZONE))} />
            <Stat label="Review wait" value={formatHoursDecimal(wait)} />
            <Stat label="Revisions" value={t.revisionCount} />
            <Stat label="Commitment variance (days)" value={formatVariance(variance)} tone={variance == null ? undefined : variance > 0 ? "red" : "green"} />
            <Stat label="SLA" value={SHEET_SLA_LABEL[sla]} tone={sla === "ON_TIME" ? "green" : sla === "LATE" || sla === "OVERDUE" ? "red" : undefined} />
            <Stat label="Task completion time" value={formatDuration(turnaroundHours(t))} />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-sm text-slate-600">Preview link</span>
            <PreviewLinkCell key={t.previewLink ?? ""} action={setPreviewLink.bind(null, t.id)} link={t.previewLink} canEdit={canEditNotes} taskLabel={`${t.code} · ${t.title}`} />
          </div>
        </section>

        <section className="mt-6">
          {heading("Schedule")}
          <div className="divide-y divide-slate-100">
            {scheduleRow("Assigned", r.isAssigner ? <AutoSubmitDate action={setTaskDates} hidden={{ id: t.id }} name="assignedDate" value={dayIn(t.assignedDate, TIME_ZONE)} label="Assigned date" required /> : formatDayIn(t.assignedDate, TIME_ZONE))}
            {scheduleRow(
              "Deadline",
              r.isAssigner ? <AutoSubmitDate action={setTaskDates} hidden={{ id: t.id }} name="deadline" value={t.deadline ? dateDay(t.deadline) : ""} label="Deadline date" /> : formatDate(t.deadline),
              r.isAssigner ? <TimeSelect action={setDeadlineTime} id={t.id} name="deadlineTime" value={t.deadlineTime} label="Deadline time" /> : formatTimeSlot(t.deadlineTime),
            )}
            {scheduleRow(
              "Editor committed",
              canCommit ? <AutoSubmitDate action={setCommitment} hidden={{ id: t.id }} name="committedDate" value={t.committedDate ? dateDay(t.committedDate) : ""} label="Editor committed date" /> : formatDate(t.committedDate),
              canCommit ? <TimeSelect action={setCommitment} id={t.id} name="committedTime" value={t.committedTime} label="Editor committed time" /> : formatTimeSlot(t.committedTime),
            )}
            {scheduleRow(
              "1st submission",
              canCommit ? <AutoSubmitDate action={setFirstSubmission} hidden={{ id: t.id }} name="firstSubmittedDate" value={t.firstSubmittedDate ? dateDay(t.firstSubmittedDate) : ""} label="1st submission date" /> : formatDate(t.firstSubmittedDate),
              canCommit ? <TimeSelect action={setFirstSubmission} id={t.id} name="firstSubmittedTime" value={t.firstSubmittedTime} label="1st submission time" /> : formatTimeSlot(t.firstSubmittedTime),
            )}
          </div>
        </section>

        <section className="mt-6">
          {canEditNotes ? (
            <NotesForm key={t.notes ?? ""} action={updateNotes.bind(null, t.id)} notes={t.notes} />
          ) : (
            <dl>{fact("Notes / Remarks", t.notes ? <span className="whitespace-pre-line">{t.notes}</span> : "—")}</dl>
          )}
        </section>

        <section className="mt-6">
          {heading("Details")}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {fact("Assignee", t.assignee.name)}
            {fact("Assigned by", t.assignedBy.name)}
            {fact(
              "Reviewer",
              r.isAssigner ? (
                <AutoSubmitSelect
                  action={setReviewer}
                  hidden={{ id: t.id }}
                  name="reviewerId"
                  value={t.reviewerId ?? ""}
                  label="Reviewer"
                  className="mt-0.5 w-full py-1 text-sm"
                  options={[{ value: "", label: "No reviewer" }, ...people.filter((p) => p.id !== t.assigneeId).map((p) => ({ value: p.id, label: p.name }))]}
                />
              ) : (
                t.reviewer?.name ?? "—"
              ),
            )}
            {fact(
              "Priority",
              r.isAssigner ? (
                <AutoSubmitSelect action={setPriority} hidden={{ id: t.id }} name="priority" value={t.priority} label="Priority" options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p] }))} tones={PRIORITY_PILL} />
              ) : (
                <span className={cx(pill, PRIORITY_PILL[t.priority])}>{PRIORITY_LABEL[t.priority]}</span>
              ),
            )}
            {fact("Started", formatDayIn(t.startDate, TIME_ZONE))}
            {fact("Completed", formatDayIn(t.completedDate, TIME_ZONE))}
            {fact("Under review since", formatDayIn(t.underReviewAt, TIME_ZONE))}
            {fact("Time logged", formatHours(logged))}
            {fact("Month", monthLabel(taskMonth(t, TIME_ZONE)))}
            {fact("Reviews · reopens", `${t.reviewCount} · ${t.reopenCount}`)}
          </dl>
        </section>

        <section className="mt-6">
          {heading("History")}
          {t.events.length === 0 ? (
            <p className="text-sm text-slate-500">No changes recorded yet. History is kept from 25 Oct 2026 onwards.</p>
          ) : (
            <ol className="space-y-2 border-l-2 border-brand-200 pl-3 text-sm">
              {t.events.map((e) => (
                <li key={e.id}>
                  <div className="text-slate-800">
                    {e.kind === "STATUS" ? (ACTION_HISTORY[e.action ?? ""] ?? e.action) : e.kind === "PRIORITY" ? `Priority ${e.note}` : e.kind === "REVIEWER" ? e.note : `Blocker updated: ${e.note}`}
                    {e.kind === "STATUS" && e.fromStatus && e.toStatus && (
                      <span className="text-slate-500">
                        {" "}
                        ({PIPELINE_STATUS_LABEL[e.fromStatus]} → {PIPELINE_STATUS_LABEL[e.toStatus]})
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500">
                    {e.user.name} · {when(e.createdAt)}
                    {e.kind === "STATUS" && e.note && ` · ${e.note}`}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
        <div className="mt-6">
          <LinkButton href={`/my-tasks/${t.id}`} variant="secondary" size="sm">
            Open full task (timer, time log, edit)
          </LinkButton>
        </div>
      </aside>
    </div>
  );
}
