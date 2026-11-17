"use client";

import { useActionState, useState } from "react";
import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";

type Org = { name: string; taskApprovalRequired: boolean; autoApproveTasks: boolean; autoApproveMaxHours: string };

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
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="autoApproveTasks" defaultChecked={org.autoApproveTasks} /> Auto-approve short tasks
            </label>
            <Field label="Auto-approve tasks with time spent up to (hours)" name="autoApproveMaxHours" error={err.autoApproveMaxHours}>
              <input id="autoApproveMaxHours" name="autoApproveMaxHours" type="number" min={0} step={0.25} defaultValue={org.autoApproveMaxHours} className="input max-w-32" />
            </Field>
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
    <form action={formAction} className="max-w-xl space-y-5">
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
