"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { buttonClass, type ButtonVariant } from "./ui";
import type { ActionState } from "@/lib/actions";

/** Pending state of an ActionForm, for its SubmitButton (the form submits in a transition, not as a form action). */
const PendingContext = createContext(false);

/** Form bound to a server action returning ActionState; shows the form-level error and scrolls it into view (in a long
 * popup the submit button is far below the top, so an error up there used to go unseen). The form keeps what was typed
 * when the action fails (live test, Dec 2026: React resets a form after its action, so errors wiped New task, New project,
 * holidays and custom hours); it is cleared only after a success. */
export function ActionForm({
  action,
  children,
  className,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  children: (state: ActionState) => ReactNode;
  className?: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(async (prev: ActionState, formData: FormData) => {
    const result = await action(prev, formData);
    if (!result.error) formRef.current?.reset();
    return result;
  }, {});
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) alertRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [state]);
  return (
    <form
      ref={formRef}
      className={className}
      onSubmit={keepValuesOnSubmit(formAction)}
    >
      <PendingContext.Provider value={pending}>
        {state.error && (
          <div ref={alertRef} role="alert" className="mb-3 rounded-[10px] bg-bad-tint px-3 py-2 text-sm text-bad">
            {state.error}
          </div>
        )}
        {children(state)}
      </PendingContext.Provider>
    </form>
  );
}

/** onSubmit for a form bound to useActionState that must keep its values when the action fails: submits in a
 * transition instead of as a form action, so React doesn't reset the fields. */
export function keepValuesOnSubmit(formAction: (formData: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null;
    const formData = new FormData(e.currentTarget, submitter);
    startTransition(() => formAction(formData));
  };
}

/** True while the surrounding form (an ActionForm or a plain form action) is saving. */
export function useFormPending(): boolean {
  const status = useFormStatus();
  const inActionForm = useContext(PendingContext);
  return status.pending || inActionForm;
}

export function SubmitButton({ children, variant = "primary", size = "md" }: { children: ReactNode; variant?: ButtonVariant; size?: "sm" | "md" }) {
  const pending = useFormPending();
  return (
    <button type="submit" disabled={pending} className={buttonClass(variant, size)}>
      {pending ? "Saving…" : children}
    </button>
  );
}

export function Field({
  label,
  name,
  error,
  children,
  required,
}: {
  label: string;
  name: string;
  error?: string[];
  children: ReactNode;
  required?: boolean;
}) {
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
        {required && <span className="text-bad"> *</span>}
      </label>
      {children}
      {error?.[0] && <p className="mt-1 text-xs text-bad">{error[0]}</p>}
    </div>
  );
}

/** Small inline form for one-click server actions (status changes, deletes). */
export function InlineAction({
  action,
  children,
  variant = "secondary",
  confirm,
  hidden,
}: {
  action: (formData: FormData) => Promise<void>;
  children: ReactNode;
  variant?: ButtonVariant;
  confirm?: string;
  hidden?: Record<string, string>;
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <SubmitButton variant={variant} size="sm">
        {children}
      </SubmitButton>
    </form>
  );
}
