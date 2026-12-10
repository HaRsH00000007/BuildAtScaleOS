"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";

// Edit task, Delete, Cancel and the brief in the task panel (UI handoff, Tasks.html, Dec 2026).

type Act = (state: ActionState, formData: FormData) => Promise<ActionState>;

function ErrorLine({ error }: { error?: string }) {
  return error ? (
    <p role="alert" className="text-xs font-medium text-bad">
      {error}
    </p>
  ) : null;
}

/** Closes the form (back to the plain panel) once the action succeeds. */
function useCloseOnSuccess(action: Act, closeHref: string): [ActionState, (formData: FormData) => void, boolean] {
  const router = useRouter();
  return useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (!result.error) router.replace(closeHref, { scroll: false });
    return result;
  }, {});
}

/** Edit task: deadline and assignee. A reason is needed to move the deadline once work has started. */
export function EditTaskForm({ action, closeHref, day, time, today, assigneeId, people, backlog, assignee, canReassign }: { action: Act; closeHref: string; day: string; time: string; today: string; assigneeId: string; people: { id: string; name: string }[]; backlog: boolean; assignee: string; canReassign: boolean }) {
  const [state, formAction, pending] = useCloseOnSuccess(action, closeHref);
  return (
    <form action={formAction} aria-label="Edit task" className="space-y-2.5">
      <h3 className="text-sm font-semibold text-ink">Edit task</h3>
      <div className="flex flex-wrap gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Deadline
          <input type="date" name="day" required min={today} defaultValue={day} className="input h-10 w-auto" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Time
          <input type="time" name="time" required defaultValue={time} step={1800} className="input h-10 w-auto" />
        </label>
        {canReassign && (
          <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs text-muted">
            Assignee
            <select name="assigneeId" defaultValue={assigneeId} className="input h-10">
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Reason ({backlog ? "optional" : "needed to move the deadline"} · {assignee} sees it)
        <input name="reason" maxLength={500} placeholder="e.g. client moved the launch" className="input h-10" />
      </label>
      <p className="text-xs text-muted">
        {backlog ? "Work hasn't started, so the assignee is asked to confirm the new date, like a new task." : "Work has started, so a new date applies straight away and the assignee is told why. It is logged in Activity."}
      </p>
      <ErrorLine error={state.error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={cx(buttonClass("primary"), "min-h-11")}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        <Link href={closeHref} scroll={false} className={cx(buttonClass("secondary"), "min-h-11")}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

/** Delete: a plain confirmation; nothing was submitted, so nothing is lost but the task itself. */
export function DeleteTaskConfirm({ id, action, closeHref, listHref, told }: { id: string; action: (formData: FormData) => Promise<void>; closeHref: string; listHref: string; told: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  return (
    <form
      action={async (formData) => {
        setPending(true);
        await action(formData);
        router.replace(listHref, { scroll: false });
      }}
      className="space-y-2.5"
    >
      <input type="hidden" name="id" value={id} />
      <p className="text-sm text-ink">
        <b className="font-semibold">Delete this task?</b> Nothing has been submitted yet. It can&rsquo;t be undone{told ? `, and ${told}` : ""}.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={cx(buttonClass("danger"), "min-h-11")}>
          {pending ? "Deleting…" : "Delete task"}
        </button>
        <Link href={closeHref} scroll={false} className={cx(buttonClass("secondary"), "min-h-11")}>
          Keep it
        </Link>
      </div>
    </form>
  );
}

/** Cancel (admin): a reason everyone on the task sees. Restorable for 30 days. */
export function CancelTaskForm({ action, closeHref, whoSees }: { action: Act; closeHref: string; whoSees: string }) {
  const [state, formAction, pending] = useCloseOnSuccess(action, closeHref);
  return (
    <form action={formAction} aria-label="Cancel task" className="space-y-2.5">
      <h3 className="text-sm font-semibold text-ink">Cancel task</h3>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Reason ({whoSees})
        <input name="reason" required maxLength={500} placeholder="e.g. client dropped this deliverable" className="input h-10" />
      </label>
      <p className="text-xs text-muted">A cancelled task counts nowhere. An admin can restore it for 30 days.</p>
      <ErrorLine error={state.error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={cx(buttonClass("danger"), "min-h-11")}>
          {pending ? "Cancelling…" : "Cancel task"}
        </button>
        <Link href={closeHref} scroll={false} className={cx(buttonClass("secondary"), "min-h-11")}>
          Keep it
        </Link>
      </div>
    </form>
  );
}

/** The brief: read, or edit in place when allowed. The version before the last change can be opened. */
export function BriefEditor({ brief, canEdit, action, note, updated, before }: { brief: string; canEdit: boolean; action: Act; note: string; updated: string | null; before: string | null }) {
  const [editing, setEditing] = useState(false);
  const [state, formAction, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (!result.error) setEditing(false);
    return result;
  }, {});
  return (
    <div className="space-y-2">
      <div className="flex min-h-8 items-center gap-2">
        <h3 className="text-[15px] font-semibold text-ink">Brief</h3>
        {canEdit && !editing && (
          <button type="button" onClick={() => setEditing(true)} className="ml-auto h-8 rounded-lg border border-line px-2.5 text-xs font-medium text-ink hover:border-ink">
            Edit brief
          </button>
        )}
      </div>
      {editing ? (
        <form action={formAction} className="space-y-2">
          <textarea name="brief" rows={4} defaultValue={brief} maxLength={4000} aria-label="Brief" className="input" />
          {note && <p className="text-xs text-muted">{note}</p>}
          <ErrorLine error={state.error} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className={cx(buttonClass("primary"), "min-h-11")}>
              {pending ? "Saving…" : "Save brief"}
            </button>
            <button type="button" onClick={() => setEditing(false)} className={cx(buttonClass("secondary"), "min-h-11")}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <p className="text-sm leading-relaxed whitespace-pre-line text-ink">{brief || <span className="text-muted">No brief yet.</span>}</p>
      )}
      {updated && !editing && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">{updated} · See the version before</summary>
          <p className="mt-1.5 rounded-lg bg-sunken/70 px-2.5 py-2 leading-relaxed whitespace-pre-line">{before ? `Before: ${before}` : "Before: no brief"}</p>
        </details>
      )}
    </div>
  );
}
