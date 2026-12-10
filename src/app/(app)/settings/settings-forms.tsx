"use client";

import { useActionState, useState } from "react";
import { ActionForm, Field, SubmitButton, keepValuesOnSubmit } from "@/components/forms";
import { PeoplePicker } from "@/components/people-picker";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";

type Org = { name: string; taskApprovalRequired: boolean };

export function OrgSettingsForm({ action, org }: { action: (s: ActionState, f: FormData) => Promise<ActionState>; org: Org }) {
  return (
    <ActionForm action={action} className="space-y-3">
      {(state) => {
        const err = state.fieldErrors ?? {};
        return (
          <>
            <Field label="Organisation name (shown in the sidebar)" name="name" error={err.name} required>
              <input id="name" name="name" defaultValue={org.name} className="input" required />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="taskApprovalRequired" defaultChecked={org.taskApprovalRequired} /> Completed tasks need a reviewer&apos;s approval
            </label>
            <p className="text-xs text-muted">Every submission goes to its reviewer&apos;s Waiting on me. Nothing is approved automatically.</p>
            <SubmitButton>Save settings</SubmitButton>
          </>
        );
      }}
    </ActionForm>
  );
}

type Role = { name: string; description: string | null; permissions: string[] };

export function RoleForm({
  action,
  role,
  permissions,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  role?: Role;
  permissions: { key: string; label: string }[];
}) {
  return (
    <ActionForm action={action} className="space-y-3">
      {(state) => {
        const err = state.fieldErrors ?? {};
        return (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Role name" name="name" error={err.name} required>
                <input id="name" name="name" defaultValue={role?.name} className="input" required />
              </Field>
              <Field label="Description" name="description" error={err.description}>
                <input id="description" name="description" defaultValue={role?.description ?? ""} className="input" />
              </Field>
            </div>
            <fieldset className="grid gap-1.5 sm:grid-cols-2">
              <legend className="label">Permissions</legend>
              {permissions.map((p) => (
                <label key={p.key} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="permissions" value={p.key} defaultChecked={role?.permissions.includes(p.key)} className="mt-1" />
                  <span>
                    <span className="font-mono text-xs text-slate-500">{p.key}</span>
                    <span className="block text-slate-700">{p.label}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <SubmitButton>{role ? "Save role" : "Create role"}</SubmitButton>
          </>
        );
      }}
    </ActionForm>
  );
}

type Profile = { phone: string | null; morningSummary: "WHATSAPP" | "EMAIL" | "OFF"; notifyMe: boolean; calendarSync: boolean };

/** Settings › Profile and notifications (UI handoff). The choices are stored now; reminders go out once WhatsApp and
 * Google Calendar are connected. */
export function ProfileForm({ action, profile }: { action: (s: ActionState, f: FormData) => Promise<ActionState>; profile: Profile }) {
  const [saves, setSaves] = useState(0);
  const [state, formAction, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (!result.error) setSaves((n) => n + 1);
    return result;
  }, {});
  const [summary, setSummary] = useState(profile.morningSummary);
  return (
    <form onSubmit={keepValuesOnSubmit(formAction)} className="max-w-xl space-y-5">
      <Field label="WhatsApp number" name="phone" error={state.fieldErrors?.phone}>
        <input id="phone" name="phone" defaultValue={profile.phone ?? ""} placeholder="+91 98xxx xxxxx" className="input" />
      </Field>
      <fieldset>
        <legend className="label">Morning summary</legend>
        <input type="hidden" name="morningSummary" value={summary} />
        <div className="inline-flex flex-wrap rounded-full bg-sunken p-1">
          {(
            [
              ["WHATSAPP", "WhatsApp at 9:00 AM"],
              ["EMAIL", "Email at 9:00 AM"],
              ["OFF", "Off"],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={summary === value} onClick={() => setSummary(value)} className={cx("h-9 rounded-full px-4 text-sm", summary === value ? "bg-ink text-on-dark" : "text-muted hover:text-ink")}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="flex items-start gap-2.5 text-sm text-ink">
        <input type="checkbox" name="notifyMe" defaultChecked={profile.notifyMe} className="mt-0.5 size-4 accent-ink" />
        Notify me when I&apos;m assigned, asked for changes, or a review waits on me
      </label>
      <label className="flex items-start gap-2.5 text-sm text-ink">
        <input type="checkbox" name="calendarSync" defaultChecked={profile.calendarSync} className="mt-0.5 size-4 accent-ink" />
        Sync my due dates to Google Calendar
      </label>
      <p className="text-xs text-muted">Your choices are saved now. Messages and calendar entries start once WhatsApp and Google Calendar are connected.</p>
      {state.error && <p className="text-sm text-bad">{state.error}</p>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        {saves > 0 && !pending && !state.error && <span className="text-sm text-good">Saved</span>}
      </div>
    </form>
  );
}

/** Settings › Lists › Manage priorities: a name for each of the four levels, most urgent first. */
export function PriorityForm({
  action,
  levels,
  cancelHref,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  levels: { key: string; name: string; defaultName: string }[];
  cancelHref: string;
}) {
  return (
    <ActionForm action={action} className="space-y-3">
      {(state) => (
        <>
          <p className="text-[13px] text-muted">Rename the four levels. Tasks keep their level; only the name shown everywhere changes. Leave a box empty to use the default name.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {levels.map((l, i) => (
              <Field key={l.key} label={`Level ${i + 1}${i === 0 ? " (most urgent)" : i === levels.length - 1 ? " (least urgent)" : ""}`} name={`label_${l.key}`} error={state.fieldErrors?.[`label_${l.key}`]}>
                <input id={`label_${l.key}`} name={`label_${l.key}`} defaultValue={l.name} placeholder={l.defaultName} maxLength={30} className="input" />
              </Field>
            ))}
          </div>
          <div className="flex gap-2">
            <SubmitButton>Save priorities</SubmitButton>
            <a href={cancelHref} className={buttonClass("secondary")}>
              Cancel
            </a>
          </div>
        </>
      )}
    </ActionForm>
  );
}

/** Designations as chips: pick one already used in the organisation or type a new one. Posted as `designations`. */
function DesignationsPicker({ known, defaults }: { known: string[]; defaults: string[] }) {
  const [picked, setPicked] = useState<string[]>(defaults);
  const [typed, setTyped] = useState("");
  const has = (n: string) => picked.some((p) => p.toLowerCase() === n.trim().toLowerCase());
  const add = (raw: string) => {
    const name = raw.trim().replace(/\s+/g, " ");
    if (name.length < 2 || has(name)) return;
    // Reuse the spelling already in use when it only differs in case.
    setPicked([...picked, known.find((k) => k.toLowerCase() === name.toLowerCase()) ?? name]);
    setTyped("");
  };
  const left = known.filter((k) => !has(k));
  return (
    <div className="rounded-[10px] border border-line bg-field px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {picked.map((d) => (
          <span key={d} className="inline-flex items-center gap-1 rounded-full bg-ink py-1 pr-1.5 pl-3 text-[13px] text-on-dark">
            <input type="hidden" name="designations" value={d} />
            {d}
            <button type="button" onClick={() => setPicked(picked.filter((x) => x !== d))} aria-label={`Remove ${d}`} className="rounded-full px-1 text-on-dark-muted hover:text-on-dark">
              ×
            </button>
          </span>
        ))}
        {left.length > 0 && (
          <select aria-label="Add an existing designation" value="" onChange={(e) => e.target.value && add(e.target.value)} className="h-8 rounded-full border border-dashed border-subtle bg-transparent px-2 text-[13px] text-ink">
            <option value="">Add existing…</option>
            {left.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(typed);
            }
          }}
          aria-label="New designation"
          placeholder="New designation, e.g. Senior Video Editor"
          maxLength={80}
          className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-surface px-3 text-sm outline-none focus:border-ink"
        />
        <button type="button" onClick={() => add(typed)} className={buttonClass("secondary", "sm")}>
          + Add new
        </button>
      </div>
    </div>
  );
}

/** Settings › Departments: Add / Edit department (Harmony's dialog, with only Managers and Designations). */
export function DepartmentForm({
  action,
  people,
  knownDesignations,
  department,
  cancelHref,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  people: { id: string; name: string }[];
  knownDesignations: string[];
  department?: { name: string; managerIds: string[]; designations: string[] };
  cancelHref: string;
}) {
  return (
    <ActionForm action={action} className="space-y-4">
      {(state) => {
        const err = state.fieldErrors ?? {};
        return (
          <>
            <Field label="Department name" name="name" error={err.name} required>
              <input id="name" name="name" defaultValue={department?.name} maxLength={80} className="input" required autoFocus placeholder="e.g. Entertainment" />
            </Field>
            <div>
              <span className="label">Managers</span>
              <PeoplePicker name="managerIds" people={people} defaultIds={department?.managerIds} label="Add a manager" placeholder="+ Add a manager" />
            </div>
            <div>
              <span className="label">Designations</span>
              <DesignationsPicker known={knownDesignations} defaults={department?.designations ?? []} />
              {err.designations?.[0] && <p className="mt-1 text-xs text-bad">{err.designations[0]}</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
              <a href={cancelHref} className={buttonClass("secondary")}>
                Back
              </a>
              <SubmitButton>Save</SubmitButton>
            </div>
          </>
        );
      }}
    </ActionForm>
  );
}
