"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";

// Deadline agreement in the task panel and on Home (UI handoff, Tasks.html / Main.html, Dec 2026).

type Act = (state: ActionState, formData: FormData) => Promise<ActionState>;

/** "Can you deliver by …?" Yes, or Propose another date (opens the date form). */
export function DateQuestion({ id, due, yesBy, confirm, request, creator, today, defaultDay }: { id: string; due: string; yesBy: string; confirm: (formData: FormData) => Promise<void>; request: Act; creator: string; today: string; defaultDay: string }) {
  const [proposing, setProposing] = useState(false);
  if (proposing) return <DateRequestForm title="Propose another date" action={request} creator={creator} today={today} defaultDay={defaultDay} onCancel={() => setProposing(false)} />;
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <span className="w-full text-sm text-ink">
        Can you deliver by <b className="font-semibold">{due}</b>?
      </span>
      <form action={confirm}>
        <input type="hidden" name="id" value={id} />
        <button type="submit" className={cx(buttonClass("primary"), "min-h-11")}>
          Yes
        </button>
      </form>
      <button type="button" onClick={() => setProposing(true)} className={cx(buttonClass("secondary"), "min-h-11")}>
        Propose another date
      </button>
      <span className="w-full text-xs text-muted">Pressing Start, or no answer by {yesBy}, also counts as yes.</span>
    </div>
  );
}

/** The date form: Propose another date (first answer) or Ask for more time. A later date needs a reason. */
export function DateRequestForm({ title, action, creator, today, defaultDay, onCancel }: { title: string; action: Act; creator: string; today: string; defaultDay: string; onCancel?: () => void }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} aria-label={title} className="space-y-2.5">
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <div className="flex flex-wrap gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted">
          New date
          <input type="date" name="day" required min={today} defaultValue={defaultDay} className="input h-10 w-auto" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Time
          <input type="time" name="time" required defaultValue="18:00" step={1800} className="input h-10 w-auto" />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-xs text-muted">
        Reason ({creator} sees this)
        <input name="reason" maxLength={500} placeholder="e.g. client files arrive Thursday" className="input h-10" />
      </label>
      {state.error && (
        <p role="alert" className="text-xs font-medium text-bad">
          {state.error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={cx(buttonClass("primary"), "min-h-11")}>
          {pending ? "Sending…" : `Send to ${creator}`}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={cx(buttonClass("secondary"), "min-h-11")}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** The creator's one answer to a requested date: Accept or Keep, with an optional note. */
export function DateDecision({ who, proposed, proposedShort, current, currentShort, reason, autoBy, more, action }: { who: string; proposed: string; proposedShort: string; current: string; currentShort: string; reason: string | null; autoBy: string; more: boolean; action: Act }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-2">
      <p className="text-sm leading-snug text-ink">
        <b className="font-semibold">{who}</b> {more ? "asks for more time, to" : "asks for"} <b className="font-semibold">{proposed}</b> instead of {current}
        {reason ? `: “${reason}”` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="choice" value="accept" disabled={pending} className={cx(buttonClass("primary"), "min-h-11")}>
          Accept {proposedShort}
        </button>
        <button type="submit" name="choice" value="keep" disabled={pending} className={cx(buttonClass("secondary"), "min-h-11")}>
          Keep {currentShort}
        </button>
        <input name="note" maxLength={500} placeholder="Note (optional)" aria-label={`Note to ${who} (optional)`} className="input h-11 min-w-0 flex-[1_1_150px]" />
      </div>
      {state.error && (
        <p role="alert" className="text-xs font-medium text-bad">
          {state.error}
        </p>
      )}
      <p className="text-xs text-muted">
        One answer, no counter-offers. With no answer by {autoBy}, {proposedShort} is accepted.
      </p>
    </form>
  );
}

export type MenuItem = { label: string; note: string; href: string; danger?: boolean };

/** The panel's three-dot menu (Ask for more time; Edit and Delete join it later). Closes on outside click or Escape. */
export function TaskMenu({ items }: { items: MenuItem[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent | KeyboardEvent) => {
      const d = ref.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  if (!items.length) return null;
  return (
    <details ref={ref} className="relative">
      <summary aria-label="More actions" className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-[10px] border border-line text-ink hover:border-ink [&::-webkit-details-marker]:hidden">
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-current">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </summary>
      <div role="menu" className="absolute right-0 z-20 mt-1.5 w-64 rounded-xl border border-line bg-surface p-1.5 shadow-lg">
        {items.map((i) => (
          <Link
            key={i.label}
            role="menuitem"
            href={i.href}
            scroll={false}
            onClick={() => ref.current && (ref.current.open = false)}
            className={cx("flex min-h-11 flex-col items-start gap-0.5 rounded-lg px-2.5 py-2 text-sm font-medium hover:bg-selected", i.danger ? "text-bad" : "text-ink")}
          >
            {i.label}
            <span className="text-xs font-normal text-muted">{i.note}</span>
          </Link>
        ))}
      </div>
    </details>
  );
}

/** A tinted strip in the panel, under the facts. */
export function DateStrip({ children }: { children: ReactNode }) {
  return <div className="border-t border-line-soft bg-sunken/70 px-5 py-3.5">{children}</div>;
}
