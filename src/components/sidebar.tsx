"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavIcon, NavItem } from "@/lib/nav";
import { AnimatedLogo } from "./animated-logo";
import { PRODUCT_NAME } from "./brand";
import { cx } from "./ui";

// The handoff's sidebar: black, 220 px, icon + label rows with counts, the signed-in person at the bottom.

const ICONS: Record<NavIcon, string> = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  tasks: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  dot: "M12 12h.01",
};

function Icon({ name }: { name: NavIcon }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] shrink-0 fill-none stroke-current" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      <path d={ICONS[name]} />
    </svg>
  );
}

export function Sidebar({
  items,
  orgName,
  counts,
  user,
  signOut,
}: {
  items: NavItem[];
  orgName: string;
  counts: { tasks: number; reports: number };
  user: { name: string; detail: string };
  signOut: () => Promise<void>;
}) {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");
  return (
    <aside className="hidden w-[220px] shrink-0 flex-col bg-ink text-on-dark md:flex print:hidden">
      <div className="px-3.5 pt-5 pb-4">
        <AnimatedLogo />
      </div>
      {orgName !== PRODUCT_NAME && <div className="-mt-2 px-5 pb-3 text-xs text-on-dark-muted">{orgName}</div>}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3.5 pb-4">
        {items.map((item) => {
          const count = item.badge ? counts[item.badge] : undefined;
          const active = isActive(item.href);
          return (
            <div key={item.href}>
              {item.section && <div className="px-2.5 pt-4 pb-1 text-[11px] font-medium tracking-wider text-on-dark-muted/70 uppercase">{item.section}</div>}
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx("flex min-h-11 items-center gap-3 rounded-[10px] px-2.5 py-2 text-[15px]", active ? "bg-ink-700 font-medium text-on-dark" : "text-on-dark-muted hover:bg-ink-800 hover:text-on-dark")}
              >
                {item.icon && <Icon name={item.icon} />}
                <span className="min-w-0 flex-1 leading-tight">{item.label}</span>
                {count != null && count > 0 && <span className="text-xs text-on-dark-muted">{count}</span>}
              </Link>
            </div>
          );
        })}
      </nav>
      <div className="mx-3.5 flex items-center gap-3 border-t border-ink-700 py-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-on-dark text-sm font-semibold text-ink">{user.name.charAt(0).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{user.name}</div>
          <div className="truncate text-xs text-on-dark-muted">{user.detail}</div>
        </div>
        <form action={signOut}>
          <button title="Sign out" aria-label="Sign out" className="rounded-lg p-1.5 text-on-dark-muted hover:bg-ink-800 hover:text-on-dark">
            <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] fill-none stroke-current" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
            </svg>
          </button>
        </form>
      </div>
    </aside>
  );
}
