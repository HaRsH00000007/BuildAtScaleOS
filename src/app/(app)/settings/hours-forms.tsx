"use client";

import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/forms";
import { buttonClass } from "@/components/ui";
import type { ActionState } from "@/lib/actions";

// Settings › Working hours and holidays (UI handoff: Settings.html, Dec 2026).

type Action = (s: ActionState, f: FormData) => Promise<ActionState>;
const inputClass = "h-10 w-full rounded-[10px] border border-line bg-field px-3 text-sm text-ink outline-none focus:border-ink";
const labelClass = "flex flex-col gap-1.5 text-[13px] text-muted";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function WorkingHoursForm({ action, dayStart, dayEnd, workDays }: { action: Action; dayStart: string; dayEnd: string; workDays: number[] }) {
  return (
    <ActionForm action={action} className="space-y-3">
      {() => (
        <>
          <div className="grid max-w-md grid-cols-2 gap-3">
            <label className={labelClass}>
              Day starts
              <input type="time" name="dayStart" defaultValue={dayStart} className={inputClass} required />
            </label>
            <label className={labelClass}>
              Day ends
              <input type="time" name="dayEnd" defaultValue={dayEnd} className={inputClass} required />
            </label>
          </div>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-ink">
            <legend className="mb-1.5 text-[13px] text-muted">Working days</legend>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <label key={d} className="flex items-center gap-1.5">
                <input type="checkbox" name="workDays" value={d} defaultChecked={workDays.includes(d)} />
                {DAYS[d]}
              </label>
            ))}
          </fieldset>
          <SubmitButton size="sm">Save hours</SubmitButton>
        </>
      )}
    </ActionForm>
  );
}

/** React resets the fields after each submit, so the form is ready for the next holiday. */
export function HolidayForm({ action }: { action: Action }) {
  return (
    <ActionForm action={action}>
      {() => (
        <div className="flex flex-wrap items-end gap-3">
          <label className={labelClass}>
            Date
            <input type="date" name="date" className={inputClass} required />
          </label>
          <label className={`${labelClass} min-w-[200px] flex-1`}>
            Holiday name
            <input type="text" name="name" placeholder="e.g. Diwali" maxLength={60} className={inputClass} required />
          </label>
          <SubmitButton size="sm">Add holiday</SubmitButton>
        </div>
      )}
    </ActionForm>
  );
}

export function CustomHoursForm({
  action,
  people,
  value,
  cancelHref,
}: {
  action: Action;
  people: { id: string; name: string }[];
  value?: { userId: string; start: string; end: string; from: string; until: string };
  cancelHref?: string;
}) {
  return (
    <ActionForm action={action} className="rounded-xl border border-line-soft bg-cream/60 p-4">
      {() => (
        <>
          <span className="mb-3 block text-sm font-semibold text-ink">{value ? `Change ${people.find((p) => p.id === value.userId)?.name ?? "their"}'s hours` : "Add custom hours for someone"}</span>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1.4fr_1fr_1fr_1.2fr_1.2fr]">
            <label className={`${labelClass} col-span-2 sm:col-span-1`}>
              Person
              <select name="userId" defaultValue={value?.userId ?? ""} className={inputClass} required>
                <option value="" disabled>
                  Pick a person
                </option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              Starts
              <input type="time" name="start" defaultValue={value?.start ?? "10:00"} className={inputClass} required />
            </label>
            <label className={labelClass}>
              Ends
              <input type="time" name="end" defaultValue={value?.end ?? "18:00"} className={inputClass} required />
            </label>
            <label className={labelClass}>
              From
              <input type="date" name="from" defaultValue={value?.from} className={inputClass} required />
            </label>
            <label className={labelClass}>
              Until (optional)
              <input type="date" name="until" defaultValue={value?.until} className={inputClass} />
            </label>
          </div>
          <div className="mt-3 flex gap-2">
            <SubmitButton size="sm">{value ? "Save changes" : "Add"}</SubmitButton>
            {cancelHref && (
              <Link href={cancelHref} className={buttonClass("secondary", "sm")}>
                Cancel
              </Link>
            )}
          </div>
        </>
      )}
    </ActionForm>
  );
}
