import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { LoginForm } from "./login-form";

// The handoff's Sign in card (SignIn.html). Accounts and passwords are still created by an admin in Settings › Team
// and roles, so the card keeps email and password instead of Google sign-in.
export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return (
    <main className="flex min-h-screen items-center justify-center bg-ink p-4">
      <div className="w-full max-w-[420px] rounded-[20px] bg-cream p-9">
        <div className="flex items-center gap-2.5">
          <span className="font-display flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-xl leading-none text-on-dark">b</span>
          <span className="text-sm font-semibold text-ink">Buildatscale OS</span>
        </div>
        <h1 className="mt-6 text-[40px] leading-none text-ink">Sign in</h1>
        <p className="mt-2 mb-6 text-sm text-muted">Use your work email and the password your admin gave you.</p>
        <LoginForm />
        <p className="mt-5 text-xs text-muted">No account yet? Ask an admin to add you in Settings, Team and roles.</p>
      </div>
    </main>
  );
}
