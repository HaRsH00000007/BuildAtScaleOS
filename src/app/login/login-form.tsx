"use client";

import { useFormStatus } from "react-dom";
import { ActionForm, Field } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import { login } from "./actions";

function SignInButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={cx(buttonClass("primary"), "h-12 w-full text-[15px]")}>
      {pending ? "Signing in…" : "Sign in"}
    </button>
  );
}

export function LoginForm() {
  return (
    <ActionForm action={login} className="space-y-4">
      {() => (
        <>
          <Field label="Work email" name="email">
            <input id="email" name="email" type="email" autoComplete="username" required className="input" />
          </Field>
          <Field label="Password" name="password">
            <input id="password" name="password" type="password" autoComplete="current-password" required className="input" />
          </Field>
          <SignInButton />
        </>
      )}
    </ActionForm>
  );
}
