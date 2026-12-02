"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { buttonClass, type ButtonVariant } from "./ui";
import type { ActionState } from "@/lib/actions";

/** Form bound to a server action returning ActionState; shows the form-level error and scrolls it into view (in a long
 * popup the submit button is far below the top, so an error up there used to go unseen). */
export function ActionForm({
  action,
  children,
  className,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  children: (state: ActionState) => ReactNode;
  className?: string;
}) {
  const [state, formAction] = useActionState(action, {});
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) alertRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [state]);
  return (
    <form action={formAction} className={className}>
      {state.error && (
        <div ref={alertRef} role="alert" className="mb-3 rounded-[10px] bg-bad-tint px-3 py-2 text-sm text-bad">
          {state.error}
        </div>
      )}
      {children(state)}
    </form>
  );
}

export function SubmitButton({ children, variant = "primary", size = "md" }: { children: ReactNode; variant?: ButtonVariant; size?: "sm" | "md" }) {
  const { pending } = useFormStatus();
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
