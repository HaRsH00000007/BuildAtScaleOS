"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

// Phone frame (UI handoff: Mobile.html and the M*.html screens): a top bar with the logo, notifications and the
// profile button, and a bottom bar with Home, Tasks, + New task, Clients and Me. Hidden from md up, where the sidebar shows.

const PATHS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  tasks: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4",
  bell: "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0",
};

function Glyph({ d, className }: { d: string; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={cx("fill-none stroke-current", className)} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

/** Notifications button with an unread dot; opens the Inbox drawer and comes back here when it closes. */
export function InboxBell({ unread, round }: { unread: number; round?: boolean }) {
  const pathname = usePathname();
  return (
    <Link
      href={`/inbox?from=${encodeURIComponent(pathname)}`}
      aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      className={cx("relative grid size-11 shrink-0 place-items-center border border-line bg-surface text-ink hover:border-ink", round ? "rounded-full" : "rounded-[10px]")}
    >
      <Glyph d={PATHS.bell} className="size-[18px]" />
      {unread > 0 && <span className="absolute top-2 right-2.5 size-2 rounded-full bg-bad" />}
    </Link>
  );
}

export function MobileTopBar({ unread, initial }: { unread: number; initial: string }) {
  return (
    <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-cream/95 px-4 py-2.5 backdrop-blur md:hidden print:hidden">
      <Link href="/home" className="font-display mr-auto text-[22px] text-ink">
        buildatscale<span className="text-muted">OS</span>
      </Link>
      <InboxBell unread={unread} round />
      <Link href="/settings?tab=profile" aria-label="Profile and settings" className="grid size-11 place-items-center rounded-full bg-ink text-sm font-semibold text-on-dark">
        {initial}
      </Link>
    </header>
  );
}

export function MobileTabBar({ clients }: { clients: boolean }) {
  const pathname = usePathname();
  const on = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const items = [
    { label: "Home", href: "/home", d: PATHS.home },
    { label: "Tasks", href: "/ops/pipeline", d: PATHS.tasks },
    null,
    clients ? { label: "Clients", href: "/clients", d: PATHS.folder } : { label: "Settings", href: "/settings", d: PATHS.settings },
    { label: "Me", href: "/performance", d: PATHS.chart },
  ];
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex items-start justify-around bg-ink px-2 pt-1.5 pb-[max(env(safe-area-inset-bottom),8px)] md:hidden print:hidden">
      {items.map((i) =>
        i ? (
          <Link
            key={i.href}
            href={i.href}
            aria-current={on(i.href) ? "page" : undefined}
            className={cx("flex min-h-11 min-w-12 flex-col items-center justify-center gap-0.5 text-[11px]", on(i.href) ? "text-on-dark" : "text-on-dark-muted")}
          >
            <Glyph d={i.d} className="size-5" />
            {i.label}
          </Link>
        ) : (
          <Link key="new" href="/ops/pipeline?new=1" aria-label="New task" className="-mt-5 grid size-13 place-items-center rounded-full bg-on-dark text-ink shadow-lg">
            <Glyph d="M12 5v14M5 12h14" className="size-6" />
          </Link>
        ),
      )}
    </nav>
  );
}
