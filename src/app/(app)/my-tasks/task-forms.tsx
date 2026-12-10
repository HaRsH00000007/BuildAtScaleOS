"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ActionForm, useFormPending, Field, SubmitButton } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";
import { NEW_OPTION } from "@/lib/list-names";
import { formatTimeSlot, PRIORITIES, PRIORITY_LABEL, TIME_SLOTS, type Priority } from "@/lib/ops-metrics";
import { logTime } from "./actions";

// The UI handoff's New task form (NewTask.html): title; project with its client shown; assignee and reviewer (the
// project lead by default); due date; task type; priority pills; asset format; more options for notes, blocker and
// hiding the task from the client report; "Create another". The same form edits a task.
// Review feedback (Nov 2026): anyone can be the assignee or reviewer (they are added to the project), the asset format
// list ends with "+ Add new format…", and the estimate takes any number of hours (0.3 used to block the form silently).

type ProjectOption = { id: string; name: string; clients: string[]; leadId: string | null; members: { id: string; name: string }[] };
type TaskTypeOption = { id: string; name: string; department: string };
type TaskValues = {
  title: string;
  description: string | null;
  projectId: string;
  assigneeId: string;
  reviewerId: string | null;
  taskTypeId: string | null;
  deadline: string;
  deadlineTime: string | null;
  estimatedHours: string;
  priority: string;
  assetFormat: string | null;
  notes: string | null;
  hideFromClientReport: boolean;
};

/** Today in the org's time zone, YYYY-MM-DD (the earliest due date for a new task). */
const orgToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

function CreateButton({ label }: { label: string }) {
  const pending = useFormPending();
  return (
    <button type="submit" disabled={pending} className={buttonClass("primary")}>
      {pending ? "Saving…" : label}
    </button>
  );
}

export function TaskForm({
  action,
  options,
  task,
  defaultProjectId,
  currentUserId,
  returnTo,
  cancelHref,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  options: {
    projects: ProjectOption[];
    taskTypes: TaskTypeOption[];
    assetFormats: string[];
    blockerTypes: { id: string; name: string }[];
    people: { id: string; name: string }[];
    priorityLabels?: Record<Priority, string>;
    canAddLists?: boolean;
  };
  task?: TaskValues;
  defaultProjectId?: string;
  currentUserId: string;
  /** Where to go after saving (the screen the form was opened from). */
  returnTo?: string;
  /** With a cancel link the form shows the popup footer (Create another · Cancel · Create task). */
  cancelHref?: string;
}) {
  const { projects, people } = options;
  const priorityLabel = options.priorityLabels ?? PRIORITY_LABEL;
  const [projectId, setProjectId] = useState(task?.projectId ?? (projects.some((p) => p.id === defaultProjectId) ? defaultProjectId! : (projects[0]?.id ?? "")));
  const project = useMemo(() => projects.find((p) => p.id === projectId), [projects, projectId]);
  const memberIds = useMemo(() => new Set(project?.members.map((m) => m.id) ?? []), [project]);
  // Project members first, then everyone else (assigning someone adds them to the project).
  const assignable = useMemo(() => [...people.filter((p) => memberIds.has(p.id)), ...people.filter((p) => !memberIds.has(p.id))], [people, memberIds]);
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? (people.some((m) => m.id === currentUserId) ? currentUserId : (assignable[0]?.id ?? "")));
  const [assetFormat, setAssetFormat] = useState(task?.assetFormat ?? "");
  const [priority, setPriority] = useState(task?.priority ?? "NORMAL");
  const defaultReviewer = (p: ProjectOption | undefined, assignee: string) => (p?.leadId && p.leadId !== assignee ? p.leadId : "");
  const [reviewerId, setReviewerId] = useState(task ? (task.reviewerId ?? "") : defaultReviewer(project, assigneeId));
  const leadName = project?.members.find((m) => m.id === project.leadId)?.name;
  const tag = (id: string) => (id === currentUserId ? " (me)" : memberIds.has(id) ? "" : " · not on this project yet");

  return (
    <ActionForm action={action} className={cx(!cancelHref && "max-w-3xl rounded-2xl border border-line bg-surface p-6")}>
      {(state) => {
        const err = state.fieldErrors ?? {};
        return (
          <div className="space-y-4">
            {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
            <Field label="Title" name="title" error={err.title} required>
              <input id="title" name="title" defaultValue={task?.title} className="input h-12 text-[15px]" required autoFocus={!task} placeholder="e.g. Bioarc case study hero thumbnail and banner" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Project" name="projectId" error={err.projectId} required>
                <select
                  id="projectId"
                  name="projectId"
                  value={projectId}
                  onChange={(e) => {
                    const next = projects.find((p) => p.id === e.target.value);
                    setProjectId(e.target.value);
                    // Keep the assignee; the reviewer follows the new project's lead unless someone was picked.
                    if (!reviewerId || reviewerId === project?.leadId) setReviewerId(defaultReviewer(next, assigneeId));
                  }}
                  className="input"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              <div>
                <span className="label">Client (from project)</span>
                <div className="flex min-h-11 flex-wrap items-center gap-1.5">
                  {(project?.clients ?? []).map((c) => (
                    <span key={c} className="rounded-full bg-sunken px-2.5 py-1 text-[13px] text-ink">
                      {c}
                    </span>
                  ))}
                </div>
              </div>
              <Field label="Assignee" name="assigneeId" error={err.assigneeId} required>
                <select
                  id="assigneeId"
                  name="assigneeId"
                  value={assigneeId}
                  onChange={(e) => {
                    setAssigneeId(e.target.value);
                    // Keep a reviewer someone picked; otherwise follow the lead (who cannot review their own task).
                    if (!reviewerId || reviewerId === e.target.value) setReviewerId(defaultReviewer(project, e.target.value));
                  }}
                  className="input"
                >
                  {assignable.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {tag(m.id)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Reviewer" name="reviewerId" error={err.reviewerId}>
                <select id="reviewerId" name="reviewerId" value={reviewerId} onChange={(e) => setReviewerId(e.target.value)} className="input">
                  <option value="">No reviewer (whoever assigned it approves)</option>
                  {assignable
                    .filter((m) => m.id !== assigneeId)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                        {m.id === project?.leadId ? " (project lead)" : tag(m.id)}
                      </option>
                    ))}
                </select>
                {!reviewerId && leadName && project?.leadId === assigneeId && <p className="mt-1 text-xs text-muted">The lead is the assignee, so pick someone else to review.</p>}
              </Field>
              {/* New tasks need a due date and time, today or later (live test, Dec 2026: a task without one can never
                  be late, and one created already past due started out overdue). */}
              <div className="grid grid-cols-[1fr_120px] gap-2">
                <Field label={task ? "Due date" : "Due date (required)"} name="deadline" error={err.deadline}>
                  <input id="deadline" name="deadline" type="date" defaultValue={task?.deadline} min={task ? undefined : orgToday()} required={!task} className="input" />
                </Field>
                <Field label={task ? "Time" : "Time (required)"} name="deadlineTime" error={err.deadlineTime}>
                  <select id="deadlineTime" name="deadlineTime" defaultValue={task ? (task.deadlineTime ?? "") : "18:00"} required={!task} className="input px-2">
                    <option value="">—</option>
                    {TIME_SLOTS.map((s) => (
                      <option key={s} value={s}>
                        {formatTimeSlot(s)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {!task && <p className="-mt-1 text-xs text-muted">Past dates can&rsquo;t be picked. The assignee is asked once to confirm this date or propose another, with a reason.</p>}
              <Field label="Task type" name="taskTypeId" error={err.taskTypeId}>
                <select id="taskTypeId" name="taskTypeId" defaultValue={task?.taskTypeId ?? ""} className="input">
                  <option value="">General</option>
                  {options.taskTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.department} · {t.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <fieldset>
              <legend className="label">Priority</legend>
              <input type="hidden" name="priority" value={priority} />
              <div className="flex flex-wrap gap-2">
                {PRIORITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={priority === p}
                    onClick={() => setPriority(p)}
                    className={cx("h-10 rounded-full border px-4 text-sm", priority === p ? "border-ink bg-ink text-on-dark" : "border-line text-ink hover:border-ink")}
                  >
                    {priorityLabel[p]}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
              <Field label="Asset format" name="assetFormat" error={err.assetFormat}>
                <select id="assetFormat" name="assetFormat" value={assetFormat} onChange={(e) => setAssetFormat(e.target.value)} className="input">
                  <option value="">None</option>
                  {/* A format no longer on the list stays selectable on the task that has it. */}
                  {assetFormat && assetFormat !== NEW_OPTION && !options.assetFormats.includes(assetFormat) && <option value={assetFormat}>{assetFormat}</option>}
                  {options.assetFormats.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                  {options.canAddLists && <option value={NEW_OPTION}>+ Add new format…</option>}
                </select>
                {assetFormat === NEW_OPTION && (
                  <>
                    <input name="newAssetFormat" aria-label="New asset format" placeholder="e.g. 4:5 Feed Post" maxLength={60} className="input mt-2" required autoFocus />
                    {err.newAssetFormat?.[0] && <p className="mt-1 text-xs text-bad">{err.newAssetFormat[0]}</p>}
                    <p className="mt-1 text-xs text-muted">Added to the list for everyone. If it already exists, the existing one is used.</p>
                  </>
                )}
              </Field>
              <Field label="Estimate (h)" name="estimatedHours" error={err.estimatedHours}>
                <input id="estimatedHours" name="estimatedHours" type="number" inputMode="decimal" min={0} step="any" defaultValue={task?.estimatedHours} className="input" />
              </Field>
            </div>

            <details className="group border-t border-line pt-4" open={!!(task?.notes || task?.description || task?.hideFromClientReport || err.notes || err.blockerTypeId)}>
              <summary className="cursor-pointer list-none text-sm font-medium text-ink">
                <span className="mr-1.5 inline-block transition group-open:rotate-90">▸</span>
                More options: details, notes, blocker, hide from client report
              </summary>
              <div className="mt-4 space-y-4">
                <Field label="Details" name="description" error={err.description}>
                  <textarea id="description" name="description" rows={3} defaultValue={task?.description ?? ""} className="input" placeholder="The brief: what to make and anything to keep in mind" />
                </Field>
                <Field label="Notes" name="notes" error={err.notes}>
                  <textarea id="notes" name="notes" rows={2} defaultValue={task?.notes ?? ""} className="input" placeholder="Running remarks the team should see" />
                </Field>
                {!task && (
                  <Field label="Blocker" name="blockerTypeId" error={err.blockerTypeId}>
                    <select id="blockerTypeId" name="blockerTypeId" defaultValue="" className="input">
                      <option value="">None</option>
                      {options.blockerTypes.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-muted">Picking a blocker creates the task as On hold.</p>
                  </Field>
                )}
                <label className="flex items-center gap-2.5 text-sm text-ink">
                  <input type="checkbox" name="hideFromClientReport" defaultChecked={task?.hideFromClientReport} className="size-4 accent-ink" />
                  Hide from the weekly client report
                </label>
              </div>
            </details>

            {cancelHref ? (
              <div className="-mx-6 -mb-6 mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-line px-6 py-5">
                {task ? (
                  <span />
                ) : (
                  <label className="flex items-center gap-2.5 text-sm text-muted">
                    <input type="checkbox" name="createAnother" className="size-4 accent-ink" /> Create another
                  </label>
                )}
                <div className="flex gap-2">
                  <Link href={cancelHref} scroll={false} className={buttonClass("secondary")}>
                    Cancel
                  </Link>
                  <CreateButton label={task ? "Save changes" : "Create task"} />
                </div>
              </div>
            ) : (
              <SubmitButton>{task ? "Save changes" : "Create task"}</SubmitButton>
            )}
          </div>
        );
      }}
    </ActionForm>
  );
}

export function LogTimeForm({ taskId, today }: { taskId: string; today: string }) {
  return (
    <ActionForm action={logTime.bind(null, taskId)}>
      {(state) => (
        <div className="grid items-end gap-2 sm:grid-cols-[150px_100px_1fr_auto]">
          <Field label="Date" name="date" error={state.fieldErrors?.date}>
            <input id="date" name="date" type="date" defaultValue={today} max={today} className="input" />
          </Field>
          <Field label="Hours" name="hours" error={state.fieldErrors?.hours}>
            <input id="hours" name="hours" type="number" min={0.25} step={0.25} className="input" />
          </Field>
          <Field label="Note" name="note" error={state.fieldErrors?.note}>
            <input id="note" name="note" className="input" />
          </Field>
          <SubmitButton>Log time</SubmitButton>
        </div>
      )}
    </ActionForm>
  );
}
