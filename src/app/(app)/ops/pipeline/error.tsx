"use client";

import { buttonClass } from "@/components/ui";

/** Shown instead of a blank error page when the pipeline can't load or a change fails on the server. */
export default function PipelineError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto mt-16 max-w-md rounded-2xl border border-cream-200 bg-white p-8 text-center shadow-sm">
      <h1 className="text-xl font-bold text-ink">Something went wrong</h1>
      <p className="mt-1 text-sm text-slate-500">That didn&apos;t go through. Please try again.</p>
      <button type="button" onClick={reset} className={`${buttonClass("primary")} mt-4`}>
        Try again
      </button>
      {error.digest && <p className="mt-4 text-xs text-slate-400">Error reference: {error.digest}</p>}
    </div>
  );
}
