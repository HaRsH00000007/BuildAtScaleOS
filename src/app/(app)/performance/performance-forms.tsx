"use client";

import { ActionForm, Field, SubmitButton } from "@/components/forms";
import { buttonClass } from "@/components/ui";
import type { ActionState } from "@/lib/actions";

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className={buttonClass("secondary", "sm")}>
      Download as PDF
    </button>
  );
}

export function AmendForm({ action, score }: { action: (s: ActionState, f: FormData) => Promise<ActionState>; score: number }) {
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-xs font-medium text-ink underline-offset-4 hover:underline">Amend</summary>
      <ActionForm action={action} className="mt-2 w-64 rounded-xl border border-line bg-field p-3">
        {(state) => (
          <div className="space-y-2">
            <Field label="New score" name="score" error={state.fieldErrors?.score} required>
              <input id="score" name="score" type="number" min={0} max={100} step={0.1} defaultValue={score} className="input" />
            </Field>
            <Field label="Reason" name="reason" error={state.fieldErrors?.reason} required>
              <textarea id="reason" name="reason" rows={2} className="input" placeholder="Shown next to the snapshot" />
            </Field>
            <SubmitButton size="sm">Save amendment</SubmitButton>
          </div>
        )}
      </ActionForm>
    </details>
  );
}
