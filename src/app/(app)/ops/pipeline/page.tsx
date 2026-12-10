import Link from "next/link";
import type { ReactNode } from "react";
import { InlineAction } from "@/components/forms";
import {
  ActivityFeed,
  DeliveryTrio,
  PanelSection,
  ReviewRounds,
  StageBar,
  stageAside,
} from "@/components/task-sections";
import {
  Avatar,
  ChipLink,
  cx,
  Dot,
  EmptyState,
  LinkButton,
  Modal,
  Segmented,
} from "@/components/ui";
import { can, requirePermission, type CurrentUser } from "@/lib/auth";
import { listBlockerTypes } from "@/lib/blocker-types";
import { db } from "@/lib/db";
import { formatDate, formatPct, monthLabel } from "@/lib/format";
import {
  dateDay,
  dayIn,
  dueText,
  formatDayIn,
  formatTimeSlot,
  isInReview,
  sheetSla,
  TIME_SLOTS,
  PIPELINE_STATUS_LABEL,
  PIPELINE_STATUSES,
  PRIORITIES,
  pipelineSummary,
  SLA_LABEL,
  taskMonth,
  type DueTone,
  type Priority,
  type Sla,
  isOverdue,
} from "@/lib/ops-metrics";
import {
  monthOptions,
  PIPELINE_SORTS,
  pipelineWhere,
  readPipelineFilters,
} from "@/lib/ops-pipeline";
import { TIME_ZONE } from "@/lib/org";
import { applyChips, CHIPS, inScope } from "@/lib/task-chips";
import { loadTaskDetail } from "@/lib/task-detail";
import { taskFormOptions } from "@/lib/task-options";
import { taskRights } from "@/lib/task-workflow";
import { unreadCount } from "@/lib/inbox";
import { InboxBell } from "@/components/mobile-nav";
import {
  actionTarget,
  allowedActions,
  type TaskAction,
  type TaskStatus,
} from "@/lib/tasks";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { answerBy, canAskMoreTime, dateState, dayValue, formatDue, formatInstant, shortDue } from "@/lib/deadline-agreement";
import { canDecideDate } from "@/lib/deadline-workflow";
import { loadWorkCalendar } from "@/lib/work-calendar";
import { DateDecision, DateQuestion, DateRequestForm, DateStrip, TaskMenu, type MenuItem } from "./deadline-forms";
import { BriefEditor, CancelTaskForm, DeleteTaskConfirm, EditTaskForm } from "./task-admin-forms";
import { canCancelTask, canDeleteTask, canEditBrief, canEditTask, canRestoreTask, RESTORE_DAYS } from "@/lib/task-admin";
import { createTask } from "../../my-tasks/actions";
import { TaskForm } from "../../my-tasks/task-forms";
import { getPriorityLabels } from "@/lib/priority-labels";
import {
  addComment,
  blockTask,
  decideReview,
  markDoneWithLink,
  moveTask,
  answerDateRequest,
  cancelTask,
  confirmDeadline,
  deleteTaskForever,
  editTask,
  restoreTask,
  updateBrief,
  requestDate,
  setPreviewLink,
  setPriority,
  setReviewer,
  setTaskDates,
  submitForReview,
  updateBlocker,
  updateNotes,
} from "./actions";
import {
  AutoSubmitDate,
  AutoSubmitSelect,
  BlockerForm,
  CommentForm,
  CopyLinkButton,
  FinalLinkForm,
  FilterForm,
  NotesForm,
  PreviewLinkCell,
  ReviewDecisionForm,
  SubmitRoundForm,
} from "./pipeline-forms";

// Tasks (UI handoff: Tasks.html). Just me / Everyone and a person filter, chips with counts (Open, Due this week,
// Overdue, Waiting on me, Blocked, Done), client and month filters, a list that opens the task's side panel at
// ?task=TSK-052, and New task as a popup at ?new=1. The tracker sheet's fields (dates, notes, KPIs) stay in the panel;
// status changes run through the same workflow as My Tasks.

const STATUS_PILL: Record<TaskStatus, string> = {
  PIPELINE: "bg-sunken text-ink",
  IN_PROGRESS: "bg-ink text-on-dark",
  PENDING_APPROVAL: "bg-warn-tint text-warn",
  CLIENT_REVIEW: "bg-[#F1E2DA] text-[#8C4B33]",
  REJECTED: "bg-[#F3E6CF] text-warn",
  ON_HOLD: "bg-bad-tint text-bad",
  COMPLETED: "bg-good-tint text-good",
  DECLINED: "bg-sunken text-muted",
  CANCELLED: "bg-sunken text-muted line-through",
};
const PRIORITY_PILL: Record<Priority, string> = {
  URGENT: "bg-bad text-on-dark",
  HIGH: "bg-bad-tint text-bad",
  NORMAL: "bg-sunken text-ink",
  LOW: "bg-transparent text-muted ring-1 ring-line",
};
const pill =
  "inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";
const DUE_TEXT: Record<DueTone, string> = {
  red: "text-bad",
  amber: "text-warn",
  ink: "text-ink",
  grey: "text-muted",
  green: "text-good",
};
const DUE_DOT: Record<DueTone, string> = {
  red: "bg-bad",
  amber: "bg-warn",
  ink: "bg-ink",
  grey: "bg-subtle",
  green: "bg-good",
};
const SLA_PILL: Partial<Record<Sla, string>> = {
  ON_TIME: "bg-good-tint text-good",
  OVERDUE: "bg-bad-tint text-bad",
  LATE: "bg-warn-tint text-warn",
};
const SHEET_SLA_LABEL: Record<Sla, string> = {
  ...SLA_LABEL,
  ON_TIME: "On Time",
  LATE: "Late Completion",
};
const ACTION_LABEL: Record<TaskAction, string> = {
  start: "Start",
  deny: "Decline",
  hold: "Mark blocked",
  unblock: "Unblock",
  resume: "Resume",
  complete: "Submit for review",
  approve: "Approve",
  reject: "Request changes",
  revert: "Reopen",
  client_review: "Send to client review",
  done: "Mark as done",
};
/** Statuses in which Edit task can hand the task to someone else (same rule as setAssignee). */
const REASSIGNABLE_IN_PANEL: TaskStatus[] = ["PIPELINE", "IN_PROGRESS", "ON_HOLD", "REJECTED", "DECLINED"];
const selectClass =
  "h-9 rounded-[10px] border border-line bg-field px-2.5 text-[13px] text-ink outline-none hover:border-ink focus:border-ink";
const th =
  "px-3 py-3 first:pl-5 text-left text-[13px] font-normal whitespace-nowrap text-muted";
const td = "px-3 py-3.5 first:pl-5 align-middle";
const EMPTY: Record<string, string> = {
  waiting:
    "Nothing is waiting on your review. Tasks land here when someone submits work to you.",
  done: "No finished tasks here yet.",
};

const taskInclude = {
  project: {
    select: {
      id: true,
      name: true,
      client: { select: { id: true, name: true } },
    },
  },
  assignee: { select: { id: true, name: true } },
  reviewer: { select: { id: true, name: true } },
  blockerType: { select: { id: true, name: true } },
} as const;

/** Status chip; a dropdown of the statuses this user may move the task to next. Moves that need input open the panel. */
function StatusSelect({
  id,
  code,
  status,
  actions,
  panelHref,
  blockHref,
  doneHref,
}: {
  id: string;
  code: string;
  status: TaskStatus;
  actions: TaskAction[];
  panelHref: string;
  blockHref: string;
  doneHref: string;
}) {
  if (!actions.length)
    return (
      <span className={cx(pill, STATUS_PILL[status])}>
        {PIPELINE_STATUS_LABEL[status]}
      </span>
    );
  const tones: Record<string, string> = { "": STATUS_PILL[status] };
  for (const a of actions) tones[a] = STATUS_PILL[actionTarget(a)];
  const links: Record<string, string> = {};
  if (actions.includes("hold")) links.hold = blockHref;
  // Submitting needs the preview link; requesting changes needs feedback: both are filled in on the panel.
  if (actions.includes("complete")) links.complete = panelHref;
  if (actions.includes("reject")) links.reject = panelHref;
  // Mark as done from Revisions asks for the final link first.
  if (status === "REJECTED" && actions.includes("done")) links.done = doneHref;
  return (
    <AutoSubmitSelect
      key={status} // fresh dropdown once the move lands
      action={moveTask}
      hidden={{ id }}
      name="action"
      value=""
      label={`Status of ${code}`}
      options={[
        { value: "", label: PIPELINE_STATUS_LABEL[status] },
        ...actions.map((a) => ({
          value: a,
          label: PIPELINE_STATUS_LABEL[actionTarget(a)],
        })),
      ]}
      tones={tones}
      links={links}
    />
  );
}

// Half-hour time slots, or blank.

/** A summary figure above the list; with `href` it also filters the list. */
function SummaryCard({
  label,
  value,
  hint,
  href,
  active,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  href?: string;
  active?: boolean;
  tone?: "red";
}) {
  const body = (
    <>
      <div className="text-xs text-muted">{label}</div>
      <div
        className={cx(
          "font-display mt-1 text-[28px] leading-none",
          tone === "red" ? "text-bad" : "text-ink",
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </>
  );
  const box = cx(
    "block rounded-xl border px-4 py-3 transition",
    active ? "border-ink bg-surface" : "border-transparent bg-sunken/70",
  );
  return href ? (
    <Link
      href={href}
      scroll={false}
      className={cx(box, !active && "hover:border-line")}
    >
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}

// Deadlines are calendar dates stored at UTC midnight, so they are read back in UTC.
const shortDay = (d: Date) =>
  d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

export default async function TasksPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const user = await requirePermission("ops.view");
  const params = await readParams(searchParams);
  const f = readPipelineFilters(params);
  const priorityLabel = await getPriorityLabels();
  const href = (o: Record<string, string | undefined>) =>
    withParams("/ops/pipeline", params, o);
  const now = new Date();
  const today = dayIn(now, TIME_ZONE);

  const [found, clients, projects, people, blockerTypes] = await Promise.all([
    db.task.findMany({
      where: pipelineWhere(f),
      orderBy: PIPELINE_SORTS[f.sort]!.orderBy,
      include: taskInclude,
    }),
    db.client.findMany({
      where: { archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.project.findMany({
      where: f.client
        ? {
            OR: [
              { clientId: f.client },
              { otherClients: { some: { clientId: f.client } } },
            ],
          }
        : {},
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    db.user.findMany({
      where: { status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    listBlockerTypes(),
  ]);
  // The overdue filter loads everything due up to today; the deadline time decides here.
  const loaded = f.overdue ? found.filter((t) => isOverdue(t, now, TIME_ZONE)) : found;
  const { counts, shown: tasks } = applyChips(
    loaded,
    f.scope,
    f.chip,
    user.id,
    now,
    TIME_ZONE,
  );
  const summary = pipelineSummary(
    loaded.filter((t) => inScope(f.scope, undefined, t, user.id)),
    now,
    TIME_ZONE,
  );
  const rights = new Map(
    await Promise.all(
      tasks.map(async (t) => [t.id, await taskRights(user, t)] as const),
    ),
  );

  const filtersActive = !!(
    f.q ||
    f.project ||
    f.priority ||
    f.blocker ||
    f.reviewer ||
    f.status ||
    f.overdue
  );
  const finished = summary.onTime + summary.late;
  const base = {
    task: undefined,
    block: undefined,
    new: undefined,
    created: undefined,
  };

  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[40px] leading-none text-ink">Tasks</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            items={[
              {
                label: "Just me",
                href: href({ ...base, scope: undefined, assignee: undefined }),
                active: f.scope === "mine",
              },
              {
                label: "Everyone",
                href: href({ ...base, scope: "all", assignee: undefined }),
                active: f.scope === "all" && !f.assignee,
              },
            ]}
          />
          <Link
            href="/ops/pipeline/insights"
            className="flex h-11 items-center gap-2 rounded-[10px] border border-line bg-field px-4 text-sm font-medium text-ink hover:border-ink"
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-4 fill-none stroke-current"
              strokeWidth={1.7}
            >
              <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
            </svg>
            Insights
          </Link>
          <a
            href={withParams("/ops/pipeline/export", params, base)}
            className="flex h-11 items-center rounded-[10px] border border-line bg-field px-4 text-sm font-medium text-ink hover:border-ink"
          >
            Export
          </a>
          <span className="hidden md:block">
            <InboxBell unread={await unreadCount(user)} />
          </span>
          <LinkButton href={href({ ...base, new: "1" })} scroll={false}>
            + New task
          </LinkButton>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {CHIPS.map((c) => (
            <ChipLink
              key={c.key}
              href={href({
                ...base,
                chip: c.key,
                status: undefined,
                overdue: undefined,
              })}
              active={f.chip === c.key}
              count={counts[c.key]}
            >
              {c.label}
            </ChipLink>
          ))}
        </div>
        <FilterForm>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Person
            <select
              name="assignee"
              defaultValue={f.assignee ?? ""}
              className={selectClass}
              aria-label="Person"
            >
              <option value="">Anyone</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.id === user.id ? " (me)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Client
            <select
              name="client"
              defaultValue={f.client ?? ""}
              className={selectClass}
              aria-label="Client"
            >
              <option value="">All</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Month
            <select
              name="month"
              defaultValue={f.month}
              className={selectClass}
              aria-label="Month"
            >
              {monthOptions().map((m) => (
                <option key={m.value} value={m.value}>
                  {m.value === "all" ? "All time" : m.label}
                </option>
              ))}
            </select>
          </label>
          <details className="relative" open={filtersActive || undefined}>
            <summary
              className={cx(
                "flex h-9 cursor-pointer list-none items-center rounded-[10px] border px-3 text-[13px]",
                filtersActive
                  ? "border-ink text-ink"
                  : "border-line text-ink hover:border-ink",
              )}
            >
              More filters{filtersActive ? " ·" : ""}
            </summary>
            <div className="absolute right-0 z-30 mt-2 w-[300px] space-y-2.5 rounded-2xl border border-line bg-surface p-4 shadow-xl">
              <input
                name="q"
                defaultValue={f.q}
                placeholder="Search title or TSK-…"
                aria-label="Search tasks"
                className={cx(selectClass, "w-full")}
              />
              <select
                name="project"
                defaultValue={f.project ?? ""}
                className={cx(selectClass, "w-full")}
                aria-label="Project"
              >
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                name="status"
                defaultValue={f.status ?? ""}
                className={cx(selectClass, "w-full")}
                aria-label="Status"
              >
                <option value="">Any status</option>
                {PIPELINE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {PIPELINE_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
              <select
                name="priority"
                defaultValue={f.priority ?? ""}
                className={cx(selectClass, "w-full")}
                aria-label="Priority"
              >
                <option value="">Any priority</option>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {priorityLabel[p]}
                  </option>
                ))}
              </select>
              <select
                name="reviewer"
                defaultValue={f.reviewer ?? ""}
                className={cx(selectClass, "w-full")}
                aria-label="Reviewer"
              >
                <option value="">Any reviewer</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                name="blocker"
                defaultValue={f.blocker ?? ""}
                className={cx(selectClass, "w-full")}
                aria-label="Blocker"
              >
                <option value="">Any blocker</option>
                {blockerTypes.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <div className="flex items-center justify-between pt-1">
                <Link
                  href={withParams(
                    "/ops/pipeline",
                    {
                      scope: params.scope,
                      month: params.month,
                      chip: params.chip,
                    },
                    {},
                  )}
                  className="text-[13px] text-muted underline underline-offset-2"
                >
                  Clear
                </Link>
                <button className="h-9 rounded-[10px] bg-ink px-4 text-[13px] font-medium text-on-dark">
                  Apply
                </button>
              </div>
            </div>
          </details>
          {f.scope === "all" && !f.assignee && (
            <input type="hidden" name="scope" value="all" />
          )}
          {f.chip && <input type="hidden" name="chip" value={f.chip} />}
          {f.overdue && <input type="hidden" name="overdue" value="1" />}
          {f.sort !== "due" && (
            <input type="hidden" name="sort" value={f.sort} />
          )}
        </FilterForm>
      </div>

      <div className="mb-4 hidden gap-2.5 md:grid md:grid-cols-5">
        <SummaryCard
          label="Active"
          value={
            summary.total -
            summary.byStatus.COMPLETED -
            summary.byStatus.DECLINED
          }
          hint={`${summary.total} this ${f.month === "all" ? "period" : "month"}`}
        />
        <SummaryCard
          label="Under review"
          value={
            summary.byStatus.PENDING_APPROVAL + summary.byStatus.CLIENT_REVIEW
          }
          hint="Incl. client review"
          href={href({
            ...base,
            chip: undefined,
            status: "PENDING_APPROVAL",
            overdue: undefined,
          })}
          active={f.status === "PENDING_APPROVAL"}
        />
        <SummaryCard
          label="Overdue"
          value={summary.overdueOpen}
          hint="Past the due day"
          href={href({ ...base, chip: "overdue", status: undefined })}
          active={f.chip === "overdue"}
          tone={summary.overdueOpen > 0 ? "red" : undefined}
        />
        <SummaryCard
          label="Blocked"
          value={summary.byStatus.ON_HOLD}
          hint="Need attention"
          href={href({ ...base, chip: "blocked", status: undefined })}
          active={f.chip === "blocked"}
        />
        <SummaryCard
          label="On-time rate"
          value={formatPct(summary.onTimeRate)}
          hint={`${summary.onTime} of ${finished} delivered`}
        />
      </div>

      <section className="overflow-hidden rounded-2xl border border-line bg-surface">
        {tasks.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="font-medium text-ink">
              {(f.chip && EMPTY[f.chip]) ?? "No tasks match these filters."}
            </p>
            <p className="mt-1 text-sm text-muted">
              {f.scope === "mine" && !f.assignee ? (
                <>
                  You are looking at your own tasks.{" "}
                  <Link
                    href={href({ ...base, scope: "all" })}
                    className="text-ink underline underline-offset-2"
                  >
                    See everyone&apos;s
                  </Link>
                  .
                </>
              ) : (
                <Link
                  href={href({
                    ...base,
                    chip: "open",
                    status: undefined,
                    overdue: undefined,
                    q: undefined,
                    project: undefined,
                    priority: undefined,
                    blocker: undefined,
                    reviewer: undefined,
                  })}
                  className="text-ink underline underline-offset-2"
                >
                  Show all open tasks
                </Link>
              )}
            </p>
          </div>
        ) : (
          <>
            {/* Phones: one card per task (UI handoff: MTasks.html); the panel opens on tap. */}
            <ul className="divide-y divide-line-soft md:hidden">
              {tasks.map((t) => {
                const due = dueText(
                  { ...t, blockerName: t.blockerType?.name },
                  now,
                  TIME_ZONE,
                );
                return (
                  <li key={t.id}>
                    <Link
                      href={href({ ...base, task: t.code })}
                      scroll={false}
                      className="flex items-center gap-3 px-4 py-3 active:bg-selected"
                    >
                      <Dot className={DUE_DOT[due.tone]} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-ink">
                            {t.title}
                          </span>
                          {t.revisionCount > 0 && (
                            <span className="shrink-0 rounded-full border border-line px-1.5 text-[11px] text-muted">
                              Rev {t.revisionCount}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted">
                          {t.code} · {t.assignee.name} ·{" "}
                          {PIPELINE_STATUS_LABEL[t.status]}
                        </span>
                      </span>
                      <span
                        className={cx(
                          "shrink-0 text-right text-xs font-semibold whitespace-nowrap",
                          DUE_TEXT[due.tone],
                        )}
                      >
                        {due.label}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="relative hidden overflow-x-auto md:block">
              <table className="w-full min-w-[980px] text-sm">
                <thead className="border-b border-line">
                  <tr>
                    <th className={th}>Task</th>
                    <th className={th}>Assignee</th>
                    <th className={th}>Status</th>
                    <th className={th}>Priority</th>
                    <th className={th}>Due</th>
                    <th className={th}>Preview</th>
                    <th className={th}>Delivery</th>
                    <th className={th}>
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {tasks.map((t) => {
                    const r = rights.get(t.id)!;
                    const actions = allowedActions(t.status, r);
                    const sla = sheetSla(t, now, TIME_ZONE);
                    const due = dueText(
                      { ...t, blockerName: t.blockerType?.name },
                      now,
                      TIME_ZONE,
                    );
                    const open = href({ ...base, task: t.code });
                    const selected =
                      params.task === t.code || params.task === t.id;
                    return (
                      <tr
                        key={t.id}
                        className={cx(
                          "transition-colors hover:bg-selected/60",
                          selected && "bg-selected",
                        )}
                      >
                        <td
                          className={cx(td, "max-w-[260px] xl:max-w-[380px]")}
                        >
                          <div className="flex items-center gap-3">
                            <Dot className={DUE_DOT[due.tone]} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <Link
                                  href={open}
                                  scroll={false}
                                  className="truncate font-medium text-ink hover:underline"
                                  title={t.title}
                                >
                                  {t.title}
                                </Link>
                                {t.revisionCount > 0 && (
                                  <span className="shrink-0 rounded-full border border-line px-1.5 text-[11px] text-muted">
                                    Rev {t.revisionCount}
                                  </span>
                                )}
                              </div>
                              <div
                                className="mt-0.5 truncate text-xs text-muted"
                                title={`${t.project.name} · ${t.project.client.name}`}
                              >
                                {t.code} · {t.project.name}
                                {t.notes && (
                                  <span title={t.notes}> · note</span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className={td}>
                          <span className="flex items-center gap-2 whitespace-nowrap text-ink">
                            <Avatar name={t.assignee.name} size="sm" />{" "}
                            {t.assignee.name}
                          </span>
                        </td>
                        <td className={cx(td, "whitespace-nowrap")}>
                          <StatusSelect
                            id={t.id}
                            code={t.code}
                            status={t.status}
                            actions={actions}
                            panelHref={open}
                            blockHref={href({
                              ...base,
                              task: t.code,
                              block: "1",
                            })}
                            doneHref={href({ ...base, task: t.code, form: "done" })}
                          />
                        </td>
                        <td className={td}>
                          {r.isAssigner ? (
                            <AutoSubmitSelect
                              action={setPriority}
                              hidden={{ id: t.id }}
                              name="priority"
                              value={t.priority}
                              label={`Priority of ${t.code}`}
                              options={PRIORITIES.map((p) => ({
                                value: p,
                                label: priorityLabel[p],
                              }))}
                              tones={PRIORITY_PILL}
                            />
                          ) : (
                            <span
                              className={cx(pill, PRIORITY_PILL[t.priority])}
                            >
                              {priorityLabel[t.priority]}
                            </span>
                          )}
                        </td>
                        <td className={cx(td, "whitespace-nowrap")}>
                          <div
                            className={cx(
                              "text-xs font-semibold",
                              DUE_TEXT[due.tone],
                            )}
                          >
                            {due.label}
                          </div>
                          {t.deadline && (
                            <div className="mt-0.5 text-xs text-muted">
                              {shortDay(t.deadline)}
                              {t.deadlineTime &&
                                ` · ${formatTimeSlot(t.deadlineTime)}`}
                            </div>
                          )}
                        </td>
                        <td className={cx(td, "whitespace-nowrap")}>
                          <PreviewLinkCell
                            key={t.previewLink ?? ""}
                            action={setPreviewLink.bind(null, t.id)}
                            link={t.previewLink}
                            canEdit={
                              r.isAssignee || r.isAssigner || r.isReviewer
                            }
                            taskLabel={`${t.code} · ${t.title}`}
                          />
                        </td>
                        <td className={cx(td, "whitespace-nowrap")}>
                          {SLA_PILL[sla] ? (
                            <span className={cx(pill, SLA_PILL[sla])}>
                              {SHEET_SLA_LABEL[sla]}
                            </span>
                          ) : (
                            <span className="text-xs text-muted">
                              {SHEET_SLA_LABEL[sla]}
                            </span>
                          )}
                        </td>
                        <td className={cx(td, "w-10 pr-4 pl-0 text-right")}>
                          <Link
                            href={open}
                            scroll={false}
                            aria-label={`Open ${t.code}`}
                            className="inline-flex size-7 items-center justify-center rounded-full bg-sunken text-xs font-semibold text-ink hover:bg-ink hover:text-on-dark"
                          >
                            ›
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        <p className="border-t border-line-soft px-5 py-3 text-[13px] text-muted">
          {f.chip === "open"
            ? "Done tasks are hidden. Pick the Done chip to see them. "
            : ""}
          {tasks.length} {tasks.length === 1 ? "task" : "tasks"} ·{" "}
          {f.month === "all" ? "all time" : monthLabel(f.month)} · times in IST
        </p>
      </section>

      {params.task && (
        <TaskPanel
          user={user}
          taskKey={params.task}
          blockMode={params.block === "1"}
          formMode={params.form}
          closeHref={href(base)}
          panelHref={(o) => href({ ...base, task: params.task, ...o })}
          people={people}
          blockerTypes={blockerTypes}
        />
      )}
      {params.new === "1" && (
        <NewTaskPopup
          user={user}
          projectId={params.projectId}
          created={params.created}
          closeHref={href({ ...base, projectId: undefined })}
        />
      )}
    </div>
  );
}

async function NewTaskPopup({
  user,
  projectId,
  created,
  closeHref,
}: {
  user: CurrentUser;
  projectId?: string;
  created?: string;
  closeHref: string;
}) {
  const options = await taskFormOptions(user);
  return (
    <Modal title="New task" closeHref={closeHref}>
      {created && (
        <p className="-mt-1 mb-4 rounded-[10px] bg-good-tint px-3 py-2 text-sm text-good">
          Created {created}. Add the next one.
        </p>
      )}
      {options.projects.length === 0 ? (
        <EmptyState
          title={
            can(user, "projects.manage")
              ? "Every task belongs to a project, so create a project first"
              : "You are not a member of any active project"
          }
        >
          {can(user, "projects.manage") ? (
            <div className="mt-3">
              <LinkButton href="/clients?tab=projects&new=project">
                New project
              </LinkButton>
            </div>
          ) : (
            "Ask a manager to add you to one."
          )}
        </EmptyState>
      ) : (
        <TaskForm
          action={createTask}
          options={options}
          defaultProjectId={projectId}
          currentUserId={user.id}
          returnTo={closeHref}
          cancelHref={closeHref}
        />
      )}
    </Modal>
  );
}

async function TaskPanel({
  user,
  taskKey,
  blockMode,
  formMode,
  closeHref,
  panelHref,
  people,
  blockerTypes,
}: {
  user: CurrentUser;
  taskKey: string;
  blockMode: boolean;
  formMode?: string;
  closeHref: string;
  panelHref: (o: Record<string, string | undefined>) => string;
  people: { id: string; name: string }[];
  blockerTypes: { id: string; name: string }[];
}) {
  const priorityLabel = await getPriorityLabels();
  // ?task= takes the task code (TSK-052, the shareable link) or, for older links, the id.
  const t = await db.task.findFirst({
    where: { OR: [{ code: taskKey }, { id: taskKey }] },
    include: {
      ...taskInclude,
      project: {
        select: {
          id: true,
          name: true,
          client: { select: { id: true, name: true } },
          otherClients: { select: { client: { select: { name: true } } } },
        },
      },
      assignedBy: { select: { name: true } },
      taskType: { select: { name: true } },
    },
  });
  if (!t) return null;
  const now = new Date();
  const [r, detail, cal, decider, lastBrief] = await Promise.all([
    taskRights(user, t),
    loadTaskDetail(t, now),
    loadWorkCalendar(),
    canDecideDate(user, t),
    db.taskEvent.findFirst({ where: { taskId: t.id, kind: "BRIEF" }, orderBy: { createdAt: "desc" }, include: { user: { select: { name: true } } } }),
  ]);
  // Deadline agreement (live test, Dec 2026): the question, a waiting request, and Ask for more time.
  const ask = dateState(t);
  const dueFull = formatDue(t.deadline, t.deadlineTime);
  const today = dayIn(now, TIME_ZONE);
  const asking = ask === "ask" && r.isAssignee;
  const deciding = ask === "requested" && decider;
  const moreTime = r.isAssignee && !r.isAssigner && canAskMoreTime(t, now, TIME_ZONE);
  const askingMore = moreTime && formMode === "more";
  const menu: MenuItem[] = [];
  if (moreTime) menu.push({ label: "Ask for more time", note: `${t.assignedBy.name} answers once, before the deadline`, href: panelHref({ form: "more" }) });
  // Edit, delete and cancel (live test, Dec 2026).
  const admin = { isAssigner: r.isAssigner, isAdmin: r.isAdmin };
  const rounds = detail.rounds.length;
  const editable = canEditTask(t.status, admin);
  const deletable = canDeleteTask(t.status, rounds, admin);
  const cancellable = canCancelTask(t.status, rounds, admin);
  if (editable) menu.push({ label: "Edit task", note: "Deadline and assignee · logged in Activity", href: panelHref({ form: "edit" }) });
  if (deletable) menu.push({ label: "Delete task", note: "Nothing has been submitted yet", href: panelHref({ form: "delete" }), danger: true });
  else if (cancellable) menu.push({ label: "Cancel task", note: `Needs a reason · can be restored for ${RESTORE_DAYS} days`, href: panelHref({ form: "cancel" }), danger: true });
  const others = [t.assignee.name, t.assignedBy.name, t.reviewer?.name].filter((n, i, a): n is string => !!n && n !== user.name && a.indexOf(n) === i);
  const sees = (one: string, many: string) => (others.length ? `${others.join(" and ")}${others.length > 1 ? many : one}` : "");
  const dueNotes: string[] = [];
  if (ask === "ask" && !r.isAssignee) dueNotes.push(`Waiting for ${t.assignee.name} to confirm`);
  if (ask === "requested" && r.isAssignee) dueNotes.push(`You asked for ${shortDue(t.proposedDeadline!)} · waiting for ${t.assignedBy.name}`);
  if (ask === "requested" && !r.isAssignee && !decider) dueNotes.push(`${t.assignee.name} asked for ${shortDue(t.proposedDeadline!)} · waiting for ${t.assignedBy.name}`);
  if (t.extensionCount) dueNotes.push(t.extensionCount === 1 ? "1 extension request" : `${t.extensionCount} extension requests`);
  const actions = allowedActions(t.status, r);
  const due = dueText(
    { ...t, blockerName: t.blockerType?.name },
    now,
    TIME_ZONE,
  );
  const canEditBlocker =
    t.status === "ON_HOLD" && (r.isAssignee || r.isAssigner || r.isReviewer || r.isAdmin);
  const canEditNotes = r.isAssignee || r.isAssigner || r.isReviewer;
  const blocking = blockMode && actions.includes("hold");
  const canSubmit = actions.includes("complete");
  const canDecide = actions.includes("approve");
  const otherActions = actions.filter(
    (a) => !["complete", "approve", "reject", "client_review"].includes(a),
  );
  const nextRound = detail.rounds.length + 1;
  const lastRound = detail.rounds.at(-1);
  const clients = [
    t.project.client.name,
    ...t.project.otherClients.map((c) => c.client.name),
  ].join(", ");
  const fact = (label: string, value: ReactNode) => (
    <div>
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-1 text-sm text-ink">{value}</dd>
    </div>
  );
  const scheduleRow = (label: string, date: ReactNode, time?: ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="text-sm text-muted">{label}</span>
      <span className="flex items-center gap-2 text-sm text-ink">
        {date}
        {time}
      </span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <Link
        href={closeHref}
        className="absolute inset-0 bg-[#3A3934]/40"
        aria-label="Close task details"
        scroll={false}
      />
      <aside className="relative z-10 h-full w-full max-w-[460px] overflow-y-auto border-l border-line bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-4">
          <div className="min-w-0">
            <div className="text-[13px] text-muted">
              {t.code} · {clients} › {t.project.name}
            </div>
            <h2 className="mt-1 text-[22px] leading-tight font-semibold text-ink">
              {t.title}
            </h2>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <TaskMenu items={menu} />
            <CopyLinkButton path={`/ops/pipeline?task=${t.code}`} />
            <Link
              href={closeHref}
              scroll={false}
              className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-line text-ink hover:border-ink"
              aria-label="Close"
            >
              ×
            </Link>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line-soft px-5 py-5">
          {fact(
            "Status",
            <StatusSelect
              id={t.id}
              code={t.code}
              status={t.status}
              actions={actions}
              panelHref={panelHref({})}
              blockHref={panelHref({ block: "1" })}
              doneHref={panelHref({ form: "done" })}
            />,
          )}
          {fact(
            "Priority",
            r.isAssigner ? (
              <AutoSubmitSelect
                action={setPriority}
                hidden={{ id: t.id }}
                name="priority"
                value={t.priority}
                label="Priority"
                options={PRIORITIES.map((p) => ({
                  value: p,
                  label: priorityLabel[p],
                }))}
                tones={PRIORITY_PILL}
              />
            ) : (
              <span className={cx(pill, PRIORITY_PILL[t.priority])}>
                {priorityLabel[t.priority]}
              </span>
            ),
          )}
          {fact("Assignee", t.assignee.name)}
          {fact(
            "Reviewer",
            r.isAssigner ? (
              <AutoSubmitSelect
                action={setReviewer}
                hidden={{ id: t.id }}
                name="reviewerId"
                value={t.reviewerId ?? ""}
                label="Reviewer"
                className="w-full"
                options={[
                  { value: "", label: "No reviewer" },
                  ...people
                    .filter((p) => p.id !== t.assigneeId)
                    .map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            ) : (
              (t.reviewer?.name ?? `${t.assignedBy.name} (assigned it)`)
            ),
          )}
          {fact(
            "Due",
            <span className="flex flex-wrap items-center gap-2">
              {t.deadline ? dueFull : "No due date"}
              {t.deadline && (
                <span
                  className={cx(
                    "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                    DUE_TEXT[due.tone],
                  )}
                >
                  {due.label}
                </span>
              )}
              {dueNotes.length > 0 && (
                <span className="w-full text-xs text-muted">
                  {dueNotes.join(" · ")}
                </span>
              )}
            </span>,
          )}
          {fact(
            "Type · format",
            [t.taskType?.name, t.assetFormat].filter(Boolean).join(" · ") ||
              "—",
          )}
        </dl>

        {asking && (
          <DateStrip>
            <DateQuestion
              id={t.id}
              due={dueFull}
              yesBy={formatInstant(answerBy(cal, t.assigneeId, t.dateAskedAt!), TIME_ZONE)}
              confirm={confirmDeadline}
              request={requestDate.bind(null, t.id, false)}
              creator={t.assignedBy.name}
              today={today}
              defaultDay={dayValue(t.deadline)}
            />
          </DateStrip>
        )}
        {deciding && (
          <DateStrip>
            <DateDecision
              who={t.assignee.name}
              proposed={formatDue(t.proposedDeadline, t.proposedTime)}
              proposedShort={shortDue(t.proposedDeadline!)}
              current={dueFull}
              currentShort={t.deadline ? shortDue(t.deadline) : "no date"}
              reason={t.proposedReason}
              more={t.proposalMoreTime}
              autoBy={formatInstant(answerBy(cal, t.assignedById, t.proposedAt!), TIME_ZONE)}
              action={answerDateRequest.bind(null, t.id)}
            />
          </DateStrip>
        )}
        {askingMore && (
          <DateStrip>
            <DateRequestForm
              title="Ask for more time"
              action={requestDate.bind(null, t.id, true)}
              creator={t.assignedBy.name}
              today={today}
              defaultDay={dayValue(t.deadline)}
            />
            <Link href={panelHref({})} scroll={false} className="mt-2 inline-block text-xs text-muted underline underline-offset-2">
              Cancel
            </Link>
          </DateStrip>
        )}

        {formMode === "edit" && editable && (
          <DateStrip>
            <EditTaskForm
              action={editTask.bind(null, t.id)}
              closeHref={panelHref({})}
              day={dayValue(t.deadline)}
              time={t.deadlineTime ?? "18:00"}
              today={today}
              assigneeId={t.assigneeId}
              people={[...(people.some((p) => p.id === t.assigneeId) ? [] : [{ id: t.assigneeId, name: t.assignee.name }]), ...people.filter((p) => p.id !== t.reviewerId || p.id === t.assigneeId)]}
              backlog={t.status === "PIPELINE"}
              assignee={t.assignee.name}
              canReassign={REASSIGNABLE_IN_PANEL.includes(t.status)}
            />
          </DateStrip>
        )}
        {formMode === "delete" && deletable && (
          <DateStrip>
            <DeleteTaskConfirm id={t.id} action={deleteTaskForever} closeHref={panelHref({})} listHref={closeHref} told={t.assigneeId === user.id ? "" : `${t.assignee.name} won't see it again`} />
          </DateStrip>
        )}
        {formMode === "cancel" && cancellable && (
          <DateStrip>
            <CancelTaskForm action={cancelTask.bind(null, t.id)} closeHref={panelHref({})} whoSees={sees(" sees it", " see it") || "shown in Activity"} />
          </DateStrip>
        )}
        {t.status === "CANCELLED" && (
          <DateStrip>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className="flex-1 text-sm text-ink">
                <b className="font-semibold">Cancelled</b>
                {t.cancelReason ? `: “${t.cancelReason}”` : ""}. It counts nowhere.
              </p>
              {canRestoreTask(t, now, admin) && (
                <InlineAction action={restoreTask} hidden={{ id: t.id }}>
                  Restore
                </InlineAction>
              )}
            </div>
          </DateStrip>
        )}

        <section className="border-t border-line-soft px-5 py-4">
          <BriefEditor
            brief={t.description ?? ""}
            canEdit={canEditBrief(t.status, admin)}
            action={updateBrief.bind(null, t.id)}
            note={[
              r.isAssignee ? "" : `${t.assignee.name} is told and can see the old version.`,
              rounds > 0 ? "Work was already submitted on the old brief, so if this adds work, agree a new deadline too." : "",
            ]
              .filter(Boolean)
              .join(" ")}
            updated={lastBrief ? `Brief updated by ${lastBrief.user.name} · ${formatInstant(lastBrief.createdAt, TIME_ZONE)}` : null}
            before={lastBrief ? lastBrief.note || null : null}
          />
        </section>

        {formMode === "done" && t.status === "REJECTED" && actions.includes("done") ? (
          <PanelSection tint>
            <FinalLinkForm action={markDoneWithLink.bind(null, t.id)} cancelHref={panelHref({})} />
          </PanelSection>
        ) : blocking ? (
          <PanelSection title="Block this task" tint>
            <BlockerForm
              action={blockTask.bind(null, t.id)}
              blockerTypes={blockerTypes}
              allowNew={can(user, "people.manage")}
              submitLabel="Block task"
            />
          </PanelSection>
        ) : canDecide && (r.isReviewer || r.isAssigner) ? (
          <PanelSection tint>
            <ReviewDecisionForm
              action={decideReview.bind(null, t.id)}
              round={lastRound?.round ?? 1}
              link={lastRound?.link ?? t.previewLink}
              clientStage={t.status === "CLIENT_REVIEW"}
            />
          </PanelSection>
        ) : canSubmit ? (
          <PanelSection tint>
            {t.status === "IN_PROGRESS" &&
              lastRound?.outcome === "CHANGES" &&
              lastRound.feedback && (
                <p className="mb-3 rounded-[10px] bg-surface px-3 py-2 text-sm text-ink">
                  <span className="font-medium">Changes asked:</span>{" "}
                  {lastRound.feedback}
                </p>
              )}
            <SubmitRoundForm
              action={submitForReview.bind(null, t.id)}
              round={nextRound}
              link={t.previewLink}
            />
          </PanelSection>
        ) : isInReview(t.status) ? (
          <PanelSection tint>
            <p className="text-sm text-ink">
              Round {lastRound?.round ?? 1} is with{" "}
              {t.status === "CLIENT_REVIEW"
                ? "the client"
                : (t.reviewer?.name ?? t.assignedBy.name)}
              .
            </p>
          </PanelSection>
        ) : t.status === "REJECTED" && lastRound?.feedback ? (
          <PanelSection tint>
            <p className="text-sm text-ink">
              <span className="font-medium">Changes asked:</span>{" "}
              {lastRound.feedback}
            </p>
            {r.isAssignee && (
              <p className="mt-1 text-xs text-muted">
                Resume the task to work on round {nextRound}.
              </p>
            )}
          </PanelSection>
        ) : null}

        {otherActions.length > 0 && !blocking && (
          <div className="flex flex-wrap gap-1.5 border-t border-line-soft px-5 py-4">
            {otherActions.map((a) =>
              a === "hold" || (a === "done" && t.status === "REJECTED") ? (
                <LinkButton
                  key={a}
                  href={a === "hold" ? panelHref({ block: "1" }) : panelHref({ form: "done" })}
                  variant="secondary"
                  size="sm"
                  scroll={false}
                >
                  {ACTION_LABEL[a]}
                </LinkButton>
              ) : (
                <InlineAction
                  key={a}
                  action={moveTask}
                  hidden={{ id: t.id, action: a }}
                  variant={
                    a === "start" || a === "resume" ? "primary" : "secondary"
                  }
                >
                  {ACTION_LABEL[a]}
                </InlineAction>
              ),
            )}
          </div>
        )}

        {t.status === "ON_HOLD" && !blocking && (
          <PanelSection title="Blocker">
            {canEditBlocker ? (
              <BlockerForm
                key={t.blockerTypeId} // remount after a save so the select shows the saved (possibly new) reason
                action={updateBlocker.bind(null, t.id)}
                blockerTypes={blockerTypes}
                allowNew={can(user, "people.manage")}
                initial={{
                  blockerTypeId: t.blockerTypeId,
                  blockerNote: t.blockerNote,
                  clientAction: t.clientAction,
                }}
                submitLabel="Save blocker"
              />
            ) : (
              <dl className="space-y-2 text-sm">
                {fact("Why", t.blockerType?.name ?? "No reason given")}
                {t.blockerNote && fact("Note", t.blockerNote)}
                {t.clientAction && fact("Client must", t.clientAction)}
              </dl>
            )}
          </PanelSection>
        )}

        <PanelSection
          title="Time in each stage"
          aside={stageAside(detail.stages)}
        >
          <StageBar stages={detail.stages} />
        </PanelSection>

        <PanelSection
          title={`Review rounds · ${t.revisionCount} ${t.revisionCount === 1 ? "revision" : "revisions"}`}
        >
          <ReviewRounds rounds={detail.rounds} now={now} />
        </PanelSection>

        <PanelSection>
          <DeliveryTrio kpis={detail.kpis} assignee={t.assignee.name} />
        </PanelSection>

        <PanelSection title="Schedule">
          <div className="divide-y divide-line-soft">
            {scheduleRow(
              "Assigned",
              r.isAssigner ? (
                <AutoSubmitDate
                  action={setTaskDates}
                  hidden={{ id: t.id }}
                  name="assignedDate"
                  value={dayIn(t.assignedDate, TIME_ZONE)}
                  label="Assigned date"
                  required
                />
              ) : (
                formatDayIn(t.assignedDate, TIME_ZONE)
              ),
            )}
            {scheduleRow("Deadline", dueFull)}
            {scheduleRow(
              "1st submission",
              formatDate(t.firstSubmittedDate),
              <span className="text-muted">{formatTimeSlot(t.firstSubmittedTime)}</span>,
            )}
          </div>
        </PanelSection>

        <PanelSection>
          {canEditNotes ? (
            <NotesForm
              key={t.notes ?? ""}
              action={updateNotes.bind(null, t.id)}
              notes={t.notes}
            />
          ) : (
            <dl>
              {fact(
                "Notes / Remarks",
                t.notes ? (
                  <span className="whitespace-pre-line">{t.notes}</span>
                ) : (
                  "—"
                ),
              )}
            </dl>
          )}
        </PanelSection>

        <PanelSection title="Details">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {fact("Assigned by", t.assignedBy.name)}
            {fact("Month", monthLabel(taskMonth(t, TIME_ZONE)))}
            {fact("Started", formatDayIn(t.startDate, TIME_ZONE))}
            {fact("Completed", formatDayIn(t.completedDate, TIME_ZONE))}
            {fact("Reviews · reopens", `${t.reviewCount} · ${t.reopenCount}`)}
            {fact(
              "Client report",
              t.hideFromClientReport ? "Hidden" : "Included",
            )}
          </dl>
        </PanelSection>

        <PanelSection title="Activity">
          <ActivityFeed items={detail.activity} people={people.map((p) => p.name)} />
          <CommentForm action={addComment.bind(null, t.id)} people={people.filter((p) => p.id !== user.id).map((p) => p.name)} />
        </PanelSection>

        <div className="border-t border-line-soft px-5 py-5">
          <LinkButton href={`/my-tasks/${t.id}`} variant="secondary" size="sm">
            Open full task (timer, time log, edit)
          </LinkButton>
        </div>
      </aside>
    </div>
  );
}
