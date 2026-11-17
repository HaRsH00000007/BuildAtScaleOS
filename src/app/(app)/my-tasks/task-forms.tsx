"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";
import { formatTimeSlot, PRIORITIES, PRIORITY_LABEL, TIME_SLOTS } from "@/lib/ops-metrics";
import { logTime } from "./actions";

// The UI handoff's New task form (NewTask.html): title; project with its client shown; assignee and reviewer (the
// project lead by default); due date; task type; priority pills; asset format; more options for notes, blocker and
// hiding the task from the client report; "Create another". The same form edits a task.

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

function CreateButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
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
  options: { projects: ProjectOption[]; taskTypes: TaskTypeOption[]; assetFormats: string[]; blockerTypes: { id: string; name: string }[] };
  task?: TaskValues;
  defaultProjectId?: string;
  currentUserId: string;
  /** Where to go after saving (the screen the form was opened from). */
  returnTo?: string;
  /** With a cancel link the form shows the popup footer (Create another · Cancel · Create task). */
  cancelHref?: string;
}) {
  const { projects } = options;
  const [projectId, setProjectId] = useState(task?.projectId ?? (projects.some((p) => p.id === defaultProjectId) ? defaultProjectId! : (projects[0]?.id ?? "")));
  const project = useMemo(() => projects.find((p) => p.id === projectId), [projects, projectId]);
  const members = project?.members ?? [];
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? (members.some((m) => m.id === currentUserId) ? currentUserId : (members[0]?.id ?? "")));
  const [priority, setPriority] = useState(task?.priority ?? "NORMAL");
  const defaultReviewer = (p: ProjectOption | undefined, assignee: string) => (p?.leadId && p.leadId !== assignee ? p.leadId : "");
  const [reviewerId, setReviewerId] = useState(task ? (task.reviewerId ?? "") : defaultReviewer(project, assigneeId));
  const leadName = project?.members.find((m) => m.id === project.leadId)?.name;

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
                    const nextAssignee = next?.members.some((m) => m.id === assigneeId) ? assigneeId : (next?.members[0]?.id ?? "");
                    setProjectId(e.target.value);
                    setAssigneeId(nextAssignee);
                    setReviewerId(defaultReviewer(next, nextAssignee));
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
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.id === currentUserId ? " (me)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Reviewer" name="reviewerId" error={err.reviewerId}>
                <select id="reviewerId" name="reviewerId" value={reviewerId} onChange={(e) => setReviewerId(e.target.value)} className="input">
                  <option value="">No reviewer (whoever assigned it approves)</option>
                  {members
                    .filter((m) => m.id !== assigneeId)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                        {m.id === project?.leadId ? " (project lead)" : ""}
                      </option>
                    ))}
                </select>
                {!reviewerId && leadName && project?.leadId === assigneeId && <p className="mt-1 text-xs text-muted">The lead is the assignee, so pick someone else to review.</p>}
              </Field>
              <div className="grid grid-cols-[1fr_120px] gap-2">
                <Field label="Due date" name="deadline" error={err.deadline}>
                  <input id="deadline" name="deadline" type="date" defaultValue={task?.deadline} className="input" />
                </Field>
                <Field label="Time" name="deadlineTime" error={err.deadlineTime}>
                  <select id="deadlineTime" name="deadlineTime" defaultValue={task?.deadlineTime ?? ""} className="input px-2">
                    <option value="">—</option>
                    {TIME_SLOTS.map((s) => (
                      <option key={s} value={s}>
                        {formatTimeSlot(s)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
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
                    {PRIORITY_LABEL[p]}
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
              <Field label="Asset format" name="assetFormat" error={err.assetFormat}>
                <select id="assetFormat" name="assetFormat" defaultValue={task?.assetFormat ?? ""} className="input">
                  <option value="">None</option>
                  {options.assetFormats.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Estimate (h)" name="estimatedHours" error={err.estimatedHours}>
                <input id="estimatedHours" name="estimatedHours" type="number" min={0} step={0.25} defaultValue={task?.estimatedHours} className="input" />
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
