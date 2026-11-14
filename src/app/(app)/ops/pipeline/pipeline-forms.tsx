"use client";

import Form from "next/form";
import { useRouter } from "next/navigation";
import { useActionState, useState, type ReactNode } from "react";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";
import { BLOCKER_NAME_MAX, NEW_BLOCKER } from "@/lib/ops-metrics";
import { Dialog } from "../../projects/workspace-forms";

/** A select that saves as soon as it changes (priority, reviewer). Keyed on the saved value: React resets the form after the action, so it remounts with the new value. */
export function AutoSubmitSelect({
  action,
  hidden,
  name,
  value,
  options,
  label,
  className,
  tones,
  links,
}: {
  action: (formData: FormData) => Promise<void>;
  hidden: Record<string, string>;
  name: string;
  value: string;
  options: { value: string; label: string }[];
  label: string;
  className?: string;
  /** Optional colours per option value (Tailwind bg + text classes): the select becomes a coloured pill. */
  tones?: Record<string, string>;
  /** Options that open a page instead of saving (e.g. Blocked, which needs a reason first). */
  links?: Record<string, string>;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState(value); // colour follows the choice straight away, before the save lands
  const [saved, setSaved] = useState(value);
  if (saved !== value) {
    setSaved(value);
    setPicked(value);
  }
  return (
    <form action={action} className={tones ? cx("relative inline-flex rounded-full focus-within:ring-2 focus-within:ring-brand-500", tones[picked]) : undefined}>
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <select
        key={value}
        name={name}
        defaultValue={value}
        aria-label={label}
        onChange={(e) => {
          const link = links?.[e.currentTarget.value];
          if (link) {
            e.currentTarget.value = value; // nothing saved yet; the linked page takes it from here
            router.push(link, { scroll: false });
            return;
          }
          setPicked(e.currentTarget.value);
          e.currentTarget.form?.requestSubmit();
        }}
        className={cx(
          tones
            ? "cursor-pointer appearance-none rounded-full border-0 bg-transparent py-0.5 pl-2.5 pr-6 text-xs font-medium text-inherit outline-none"
            : "rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs outline-none focus:border-brand-500",
          className,
        )}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} className="bg-white text-slate-900">
            {o.label}
          </option>
        ))}
      </select>
      {tones && (
        <svg aria-hidden viewBox="0 0 10 6" className="pointer-events-none absolute right-2 top-1/2 size-2 -translate-y-1/2 fill-current">
          <path d="M0 0h10L5 6z" />
        </svg>
      )}
    </form>
  );
}

/** A date box that saves as soon as a day is picked (or cleared). Keyed on the saved value, like AutoSubmitSelect. */
export function AutoSubmitDate({
  action,
  hidden,
  name,
  value,
  label,
  required,
}: {
  action: (formData: FormData) => Promise<void>;
  hidden: Record<string, string>;
  name: string;
  value: string;
  label: string;
  required?: boolean;
}) {
  return (
    <form action={action}>
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <input
        key={value}
        type="date"
        name={name}
        defaultValue={value}
        aria-label={label}
        required={required}
        onChange={(e) => {
          if (required && !e.currentTarget.value) return; // cleared a required date: keep the saved one
          e.currentTarget.form?.requestSubmit();
        }}
        className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-700 outline-none focus:border-brand-500"
      />
    </form>
  );
}

/** The list's filter bar: dropdowns apply as soon as they change, search on Enter. */
export function FilterForm({ children }: { children: ReactNode }) {
  return (
    <Form
      action="/ops/pipeline"
      onChange={(e) => {
        if ((e.target as HTMLElement).tagName === "SELECT") e.currentTarget.requestSubmit();
      }}
      className="flex flex-wrap items-center gap-2 p-3"
    >
      {children}
    </Form>
  );
}

/** Preview link: a Submit button that opens a box to enter it; once submitted, a View link plus a way to change it. */
export function PreviewLinkCell({ action, link, canEdit, taskLabel }: { action: (state: ActionState, formData: FormData) => Promise<ActionState>; link: string | null; canEdit: boolean; taskLabel: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(async (previous: ActionState, formData: FormData) => {
    const result = await action(previous, formData);
    if (!result.error) setOpen(false);
    return result;
  }, {});
  return (
    <>
      {link ? (
        <span className="inline-flex items-center gap-2">
          <a href={link} target="_blank" rel="noopener noreferrer" title={link} className="text-sm font-semibold text-brand-700 hover:underline">
            View ↗
          </a>
          {canEdit && (
            <button type="button" onClick={() => setOpen(true)} className="text-xs text-slate-400 hover:text-slate-700">
              Change
            </button>
          )}
        </span>
      ) : canEdit ? (
        <button type="button" onClick={() => setOpen(true)} className={buttonClass("secondary", "sm")}>
          Submit
        </button>
      ) : (
        <span className="text-xs text-slate-400">Not submitted</span>
      )}
      {open && (
        <Dialog title={link ? "Change preview link" : "Submit preview link"} onClose={() => setOpen(false)}>
          <p className="-mt-2 mb-4 truncate text-sm text-slate-500">{taskLabel}</p>
          <form action={formAction} className="space-y-4 whitespace-normal">
            <div>
              <label htmlFor="previewLink" className="label">
                Preview link
              </label>
              <input id="previewLink" name="previewLink" type="url" defaultValue={link ?? ""} required={!link} autoFocus disabled={pending} placeholder="https://drive.google.com/…" className="input" />
              {state.error ? <p className="mt-1 text-xs text-rose-600">{state.error}</p> : <p className="mt-1 text-xs text-slate-500">{link ? "Leave it empty to remove the link." : "Paste the link where this work can be seen."}</p>}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className={buttonClass("secondary")}>
                Cancel
              </button>
              <button type="submit" disabled={pending} className={buttonClass("primary")}>
                {pending ? "Saving…" : link ? "Save" : "Submit"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}

/** Blocker reason form, used both to block a task and to edit the blocker of a blocked task. "Add a new blocker" reveals a
 * text box; the typed reason is saved to the shared list for everyone. */
export function BlockerForm({
  action,
  blockerTypes,
  initial,
  submitLabel,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  blockerTypes: { id: string; name: string }[];
  initial?: { blockerTypeId?: string | null; blockerNote?: string | null; clientAction?: string | null };
  submitLabel: string;
}) {
  const [choice, setChoice] = useState(initial?.blockerTypeId ?? "");
  const [newName, setNewName] = useState(""); // controlled so a failed save keeps what was typed
  return (
    <ActionForm action={action} className="space-y-3">
      {(state) => (
        <>
          <Field label="Why is it blocked?" name="blockerTypeId" error={state.fieldErrors?.blockerTypeId} required>
            <select id="blockerTypeId" name="blockerTypeId" className="input" value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">Choose…</option>
              {blockerTypes.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
              <option value={NEW_BLOCKER}>+ Add a new blocker…</option>
            </select>
          </Field>
          {choice === NEW_BLOCKER && (
            <Field label="New blocker" name="newBlocker" error={state.fieldErrors?.newBlocker} required>
              <input id="newBlocker" name="newBlocker" className="input" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={BLOCKER_NAME_MAX} autoFocus placeholder="e.g. Waiting on legal sign-off" />
            </Field>
          )}
          <Field label="Note" name="blockerNote" error={state.fieldErrors?.blockerNote}>
            <textarea id="blockerNote" name="blockerNote" rows={2} className="input" defaultValue={initial?.blockerNote ?? ""} placeholder="What exactly is missing or stuck?" />
          </Field>
          <Field label="What the client must do (if anything)" name="clientAction" error={state.fieldErrors?.clientAction}>
            <textarea id="clientAction" name="clientAction" rows={2} className="input" defaultValue={initial?.clientAction ?? ""} placeholder="e.g. Share the DNS login" />
          </Field>
          <SubmitButton size="sm">{submitLabel}</SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

/** Notes / Remarks editor in the task panel. */
export function NotesForm({ action, notes }: { action: (state: ActionState, formData: FormData) => Promise<ActionState>; notes: string | null }) {
  const [value, setValue] = useState(notes ?? ""); // controlled so a failed save keeps what was typed
  return (
    <ActionForm action={action} className="space-y-2">
      {(state) => (
        <>
          <Field label="Notes / Remarks" name="notes" error={state.fieldErrors?.notes}>
            <textarea id="notes" name="notes" rows={3} className="input" value={value} onChange={(e) => setValue(e.target.value)} maxLength={2000} placeholder="Progress, decisions, anything the team should know" />
          </Field>
          <SubmitButton size="sm" variant="secondary">
            Save notes
          </SubmitButton>
        </>
      )}
    </ActionForm>
  );
}
