"use client";

import Form from "next/form";
import { useRouter } from "next/navigation";
import { useActionState, useRef, useState, type ReactNode } from "react";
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
    <form action={action} className={tones ? cx("relative inline-flex rounded-full focus-within:ring-2 focus-within:ring-subtle", tones[picked]) : undefined}>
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
            : "rounded-[10px] border border-line bg-field px-2.5 py-2 text-sm outline-none focus:border-ink",
          className,
        )}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} className="bg-field text-ink">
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
        className="rounded-lg border border-line bg-field px-2 py-1 text-xs text-ink outline-none focus:border-ink"
      />
    </form>
  );
}

/** A filter bar: dropdowns apply as soon as they change, search on Enter. */
export function FilterForm({ children, action = "/ops/pipeline", className = "flex flex-wrap items-center gap-2" }: { children: ReactNode; action?: string; className?: string }) {
  return (
    <Form
      action={action}
      scroll={false}
      onChange={(e) => {
        if ((e.target as HTMLElement).tagName === "SELECT") e.currentTarget.requestSubmit();
      }}
      className={className}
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
          <a href={link} target="_blank" rel="noopener noreferrer" title={link} className="text-sm font-medium text-ink underline underline-offset-2">
            View ↗
          </a>
          {canEdit && (
            <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted hover:text-ink">
              Change
            </button>
          )}
        </span>
      ) : canEdit ? (
        <button type="button" onClick={() => setOpen(true)} className={buttonClass("secondary", "sm")}>
          Submit
        </button>
      ) : (
        <span className="text-xs text-subtle">Not submitted</span>
      )}
      {open && (
        <Dialog title={link ? "Change preview link" : "Submit preview link"} onClose={() => setOpen(false)}>
          <p className="-mt-2 mb-4 truncate text-sm text-muted">{taskLabel}</p>
          <form action={formAction} className="space-y-4 whitespace-normal">
            <div>
              <label htmlFor="previewLink" className="label">
                Preview link
              </label>
              <input id="previewLink" name="previewLink" type="url" defaultValue={link ?? ""} required={!link} autoFocus disabled={pending} placeholder="https://drive.google.com/…" className="input" />
              {state.error ? <p className="mt-1 text-xs text-bad">{state.error}</p> : <p className="mt-1 text-xs text-muted">{link ? "Leave it empty to remove the link." : "Paste the link where this work can be seen."}</p>}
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
  allowNew = false,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  blockerTypes: { id: string; name: string }[];
  allowNew?: boolean;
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
              {allowNew && <option value={NEW_BLOCKER}>+ Add a new blocker…</option>}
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

/** "Submit round N for review": the preview link and what changed. Submitting completes the task for review. */
export function SubmitRoundForm({ action, round, link }: { action: (state: ActionState, formData: FormData) => Promise<ActionState>; round: number; link: string | null }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <h3 className="text-[15px] font-semibold text-ink">Submit round {round} for review</h3>
      <Field label="Frame.io or preview link" name="link" error={state.fieldErrors?.link}>
        {/* Round 2 onwards starts empty: resending the previous round's link by mistake was easy (live test, Dec 2026). */}
        <input id="link" name="link" type="url" required defaultValue={round > 1 ? "" : (link ?? "")} placeholder="https://app.frame.io/reviews/…" className="input" />
      </Field>
      <Field label="What changed" name="note" error={state.fieldErrors?.note}>
        <textarea id="note" name="note" rows={2} maxLength={2000} placeholder={round > 1 ? "What you fixed since the last round" : "Anything the reviewer should know"} className="input" />
      </Field>
      {state.error && !state.fieldErrors && <p className="text-xs text-bad">{state.error}</p>}
      <button type="submit" disabled={pending} className={buttonClass("primary")}>
        {pending ? "Submitting…" : "Submit for review"}
      </button>
    </form>
  );
}

/** Mark as done from Revisions: the final link first, so the final version is on record. */
export function FinalLinkForm({ action, cancelHref }: { action: (state: ActionState, formData: FormData) => Promise<ActionState>; cancelHref: string }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (!result.error) router.replace(cancelHref, { scroll: false });
    return result;
  }, {});
  return (
    <form action={formAction} className="space-y-3">
      <h3 className="text-[15px] font-semibold text-ink">Mark as done</h3>
      <Field label="Final link" name="link" error={state.fieldErrors?.link}>
        <input id="final-link" name="link" type="url" required placeholder="https://app.frame.io/reviews/…" className="input" />
      </Field>
      {state.error && !state.fieldErrors && <p className="text-xs text-bad">{state.error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Saving…" : "Mark as done"}
        </button>
        <a href={cancelHref} className={buttonClass("secondary")}>
          Cancel
        </a>
      </div>
    </form>
  );
}

/** The reviewer's answer: Approve, Request changes (feedback required) or Send to client review. */
export function ReviewDecisionForm({
  action,
  round,
  link,
  clientStage,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  round: number;
  link: string | null;
  clientStage: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">{clientStage ? "With the client: record their answer" : `Round ${round} is waiting on you`}</h3>
        {link && (
          <a href={link} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-ink underline underline-offset-2">
            Open in Frame.io ↗
          </a>
        )}
      </div>
      <Field label="Feedback (required to request changes)" name="feedback" error={state.fieldErrors?.feedback}>
        <textarea id="feedback" name="feedback" rows={2} maxLength={2000} placeholder="What should change, or a note for the record" className="input" />
      </Field>
      <label className="flex cursor-pointer items-start gap-2.5 text-sm text-ink">
        <input type="checkbox" name="incomplete" className="mt-0.5 size-4 accent-ink" />
        <span>
          This version is incomplete
          <span className="block text-xs text-muted">It doesn&rsquo;t count as the first submission for on-time. Use with Request changes.</span>
        </span>
      </label>
      {state.fieldErrors?.incomplete && <p className="text-xs text-bad">{state.fieldErrors.incomplete[0]}</p>}
      {state.error && !state.fieldErrors && <p className="text-xs text-bad">{state.error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="decision" value="approve" disabled={pending} className={buttonClass("primary")}>
          Approve
        </button>
        <button type="submit" name="decision" value="reject" disabled={pending} className={buttonClass("secondary")}>
          Request changes
        </button>
        {!clientStage && (
          <button type="submit" name="decision" value="client_review" disabled={pending} className={buttonClass("secondary")}>
            Send to client review
          </button>
        )}
      </div>
    </form>
  );
}

/** Comment box under the activity feed, with an @mention list: typing @ shows matching people, picking one inserts
 * "@Full Name" (the Inbox tells them). The form remounts after each post, which clears it. */
export function CommentForm({ action, people = [] }: { action: (state: ActionState, formData: FormData) => Promise<ActionState>; people?: string[] }) {
  const [posted, setPosted] = useState(0);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const [state, formAction, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (!result.error) {
      setPosted((n) => n + 1);
      setQuery(null);
    }
    return result;
  }, {});
  const matches = query == null ? [] : people.filter((p) => p.toLowerCase().split(/\s+/).some((w) => w.startsWith(query.toLowerCase())) || p.toLowerCase().startsWith(query.toLowerCase())).slice(0, 6);
  const readQuery = (el: HTMLTextAreaElement) => {
    const before = el.value.slice(0, el.selectionStart);
    const m = before.match(/(?:^|\s)@([\p{L}]*)$/u);
    setQuery(m ? m[1] : null);
    setActive(0);
  };
  const pick = (name: string) => {
    const el = boxRef.current;
    if (!el) return;
    const caret = el.selectionStart;
    const before = el.value.slice(0, caret).replace(/@([\p{L}]*)$/u, `@${name} `);
    el.value = before + el.value.slice(caret);
    el.focus();
    el.setSelectionRange(before.length, before.length);
    setQuery(null);
  };
  return (
    <form key={posted} action={formAction} className="relative flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <textarea
          ref={boxRef}
          name="body"
          rows={1}
          required
          maxLength={2000}
          placeholder="Comment · type @ to mention someone"
          aria-label="Comment"
          aria-autocomplete="list"
          aria-expanded={matches.length > 0}
          className="input min-h-11 resize-y"
          onInput={(e) => readQuery(e.currentTarget)}
          onClick={(e) => readQuery(e.currentTarget)}
          onKeyDown={(e) => {
            if (!matches.length) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
            } else if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              pick(matches[active]!);
            } else if (e.key === "Escape") setQuery(null);
          }}
        />
        {matches.length > 0 && (
          <ul role="listbox" aria-label="People to mention" className="absolute bottom-full left-0 z-20 mb-1 w-64 rounded-xl border border-line bg-surface p-1 shadow-lg">
            {matches.map((name, i) => (
              <li key={name} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(name);
                  }}
                  className={cx("flex min-h-10 w-full items-center rounded-lg px-2.5 text-left text-sm text-ink", i === active ? "bg-selected" : "hover:bg-selected")}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        )}
        {state.error && <p className="mt-1 text-xs text-bad">{state.fieldErrors?.body?.[0] ?? state.error}</p>}
      </div>
      <button type="submit" disabled={pending} className={buttonClass("secondary")}>
        {pending ? "Posting…" : "Comment"}
      </button>
    </form>
  );
}

/** Copies the task's own link (?task=TSK-052), so it can be shared or sent as a reminder. */
export function CopyLinkButton({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={copied ? "Link copied" : "Copy link to this task"}
      aria-label="Copy link to this task"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          // Clipboard blocked by the browser: nothing to do.
        }
      }}
      className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-line text-ink hover:border-ink"
    >
      {copied ? (
        <span className="text-xs">✓</span>
      ) : (
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current" strokeWidth={1.8} strokeLinecap="round">
          <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
        </svg>
      )}
    </button>
  );
}
