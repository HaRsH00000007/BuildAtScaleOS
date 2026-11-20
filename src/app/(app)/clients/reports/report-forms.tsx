"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { ActionForm } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";

type Item = { id: string; label: string; checked: boolean };

function IntentButton({ intent, children, variant }: { intent: string; children: string; variant: "primary" | "secondary" }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" name="intent" value={intent} disabled={pending} className={cx(buttonClass(variant), "w-full justify-center")}>
      {children}
    </button>
  );
}

/** The approval column: editable summary, tasks in the report, who it goes to, and the approve buttons. */
export function ReportApprovalForm({
  action,
  summary,
  tasks,
  recipients,
  shownTaskIds,
  hiddenTaskIds,
  view,
  sendLabel,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  summary: string;
  tasks: Item[];
  recipients: Item[];
  shownTaskIds: string[];
  hiddenTaskIds: string[];
  view: string;
  sendLabel: string;
}) {
  return (
    <ActionForm action={action} className="space-y-5">
      {() => (
        <>
          <input type="hidden" name="shownTaskIds" value={shownTaskIds.join(",")} />
          <input type="hidden" name="hiddenTaskIds" value={hiddenTaskIds.join(",")} />
          <input type="hidden" name="view" value={view} />
          <label className="block">
            <span className="label">Summary line (editable)</span>
            <textarea name="summary" rows={5} defaultValue={summary} maxLength={600} className="input" />
          </label>
          <fieldset>
            <legend className="label">Tasks in this report</legend>
            {tasks.length === 0 ? (
              <p className="text-[13px] text-muted">Nothing was approved this week.</p>
            ) : (
              <div className="space-y-2">
                {tasks.map((t) => (
                  <label key={t.id} className="flex items-start gap-2.5 text-sm text-ink">
                    <input type="checkbox" name="task" value={t.id} defaultChecked={t.checked} className="mt-0.5 size-4 accent-ink" />
                    {t.label}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <fieldset>
            <legend className="label">Send to</legend>
            {recipients.length === 0 ? (
              <p className="text-[13px] text-muted">No contacts yet. Add them on the client.</p>
            ) : (
              <div className="space-y-2">
                {recipients.map((r) => (
                  <label key={r.id} className="flex items-start gap-2.5 text-sm text-ink">
                    <input type="checkbox" name="recipient" value={r.id} defaultChecked={r.checked} className="mt-0.5 size-4 accent-ink" />
                    {r.label}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <div className="space-y-2 border-t border-line pt-4">
            <IntentButton intent="sat" variant="primary">{`Approve · send ${sendLabel}`}</IntentButton>
            <IntentButton intent="now" variant="secondary">
              Approve and send now
            </IntentButton>
            <button type="submit" name="intent" value="save" className="w-full text-center text-[13px] text-muted underline-offset-4 hover:text-ink hover:underline">
              Save changes without approving
            </button>
            <p className="text-xs text-muted">Not approved by Saturday 10:00? It waits, and stays on Reports to approve.</p>
          </div>
        </>
      )}
    </ActionForm>
  );
}

export function CopyTextButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          // Clipboard blocked by the browser.
        }
      }}
      className={buttonClass("secondary", "sm")}
    >
      {copied ? "Copied" : label}
    </button>
  );
}
