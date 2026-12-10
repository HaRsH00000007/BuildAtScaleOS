import Link from "next/link";
import { InlineAction } from "@/components/forms";
import { cx } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { loadInbox, whenLabel, type InboxKind } from "@/lib/inbox";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { markAllRead } from "./actions";

// Notifications (UI handoff: Inbox.html): a drawer with All, Reviews and Mentions, unread rows marked with a dot, and
// Mark all read. Every row opens what it is about. ?from= is the page to go back to when the drawer closes.

const TABS: { key: "all" | "review" | "mention"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "review", label: "Reviews" },
  { key: "mention", label: "Mentions" },
];
const KIND_ICON: Record<InboxKind, string> = {
  review: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  mention: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1",
  due: "M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
  report: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5",
  assigned: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6",
  score: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  date: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
};

export default async function InboxPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const f = params.f === "review" || params.f === "mention" ? params.f : "all";
  const back = params.from && params.from.startsWith("/") && !params.from.startsWith("//") ? params.from : "/home";
  const now = new Date();
  const all = await loadInbox(user, now);
  const items = all.filter((i) => f === "all" || i.kind === f);
  const unread = all.filter((i) => i.unread).length;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <Link href={back} aria-label="Close notifications" className="absolute inset-0 bg-ink/30" />
      <section aria-labelledby="inbox-h" className="relative flex h-full w-full max-w-[440px] flex-col bg-surface shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <h1 id="inbox-h" className="mr-auto text-[26px] text-ink">
            Notifications
          </h1>
          {unread > 0 && (
            <InlineAction action={markAllRead} variant="ghost">
              Mark all read
            </InlineAction>
          )}
          <Link href={back} aria-label="Close" className="grid size-10 place-items-center rounded-[10px] text-muted hover:bg-sunken hover:text-ink">
            <svg aria-hidden viewBox="0 0 24 24" className="size-5 fill-none stroke-current" strokeWidth={1.8} strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </Link>
        </div>
        <div role="tablist" aria-label="Show" className="mx-5 my-3 flex rounded-full bg-sunken p-1">
          {TABS.map((t) => (
            <Link
              key={t.key}
              role="tab"
              aria-selected={f === t.key}
              href={withParams("/inbox", { from: params.from }, { f: t.key === "all" ? undefined : t.key })}
              className={cx("flex h-9 flex-1 items-center justify-center rounded-full text-[13px] font-medium", f === t.key ? "bg-ink text-on-dark" : "text-muted hover:text-ink")}
            >
              {t.label}
            </Link>
          ))}
        </div>
        <div className="text-[13px] text-muted">
          <p className="px-5 pb-2">{unread ? `${unread} unread` : "All caught up"}</p>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {items.length === 0 && <li className="px-5 py-10 text-center text-sm text-muted">Nothing here yet.</li>}
          {items.map((i) => (
            <li key={i.key}>
              <Link href={i.href} className={cx("flex items-start gap-3 border-t border-line-soft px-5 py-3.5 hover:bg-selected", i.unread && "bg-field")}>
                <span aria-hidden className={cx("mt-1.5 size-2 shrink-0 rounded-full", i.unread ? "bg-ink" : "bg-transparent")} />
                <svg aria-hidden viewBox="0 0 24 24" className="mt-0.5 size-[18px] shrink-0 fill-none stroke-muted" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
                  <path d={KIND_ICON[i.kind]} />
                </svg>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm text-ink">
                    <b className="font-semibold">{i.who}</b> {i.text}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted">{whenLabel(i.at, now)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
