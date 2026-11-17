import Link from "next/link";
import type { ReactNode } from "react";
import { initials } from "@/lib/format";

// Building blocks styled after the Buildatscale OS UI handoff (buildatscale-os-ui.zip): serif page titles, cream
// cards with soft lines, ink buttons, pill chips.

export function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export function PageHeader({ title, subtitle, actions, crumbs }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: ReactNode }) {
  return (
    <div className="mb-6">
      {crumbs && <div className="mb-2 text-[13px] text-muted">{crumbs}</div>}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[40px] leading-[1.05] tracking-tight text-ink">{title}</h1>
          {subtitle && <div className="mt-1.5 text-[13px] text-muted">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Card({ title, actions, children, className, flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <section className={cx("rounded-2xl border border-line bg-surface", !flush && "p-5", className)}>
      {(title || actions) && (
        <div className={cx("flex items-center justify-between gap-2", flush ? "px-5 pt-4 pb-3" : "mb-3")}>
          {title && <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

const buttonStyles = {
  primary: "bg-ink text-on-dark hover:bg-ink-800",
  secondary: "border border-line bg-field text-ink hover:border-ink",
  danger: "bg-bad text-on-dark hover:opacity-90",
  ghost: "text-muted hover:bg-sunken hover:text-ink",
};

export type ButtonVariant = keyof typeof buttonStyles;

export function buttonClass(variant: ButtonVariant = "primary", size: "sm" | "md" = "md") {
  return cx(
    "inline-flex items-center justify-center gap-1.5 rounded-[10px] font-medium whitespace-nowrap transition disabled:opacity-50",
    size === "sm" ? "h-8 px-3 text-[13px]" : "h-11 px-4 text-sm",
    buttonStyles[variant],
  );
}

export function LinkButton({ href, children, variant = "primary", size = "md", scroll }: { href: string; children: ReactNode; variant?: ButtonVariant; size?: "sm" | "md"; scroll?: boolean }) {
  return (
    <Link href={href} scroll={scroll} className={buttonClass(variant, size)}>
      {children}
    </Link>
  );
}

export type Tone = "slate" | "brand" | "green" | "amber" | "red" | "blue";

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: Tone }) {
  const tones: Record<Tone, string> = {
    slate: "bg-sunken text-muted",
    brand: "bg-ink text-on-dark",
    green: "bg-good-tint text-good",
    amber: "bg-warn-tint text-warn",
    red: "bg-bad-tint text-bad",
    blue: "bg-selected text-ink",
  };
  return <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", tones[tone])}>{children}</span>;
}

/** The handoff's avatar: a cream circle with the initial(s). */
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const sizes = { sm: "h-7 w-7 text-[11px]", md: "h-9 w-9 text-xs", lg: "h-12 w-12 text-base" };
  return (
    <span className={cx("inline-flex shrink-0 items-center justify-center rounded-full bg-sunken font-semibold text-ink", sizes[size])} title={name}>
      {initials(name).slice(0, size === "sm" ? 1 : 2)}
    </span>
  );
}

/** Two-way switch rendered as links (keeps state in the URL), e.g. Just me / Everyone. */
export function Segmented({ items }: { items: { label: ReactNode; href: string; active: boolean }[] }) {
  return (
    <div className="flex rounded-full bg-sunken p-1 text-sm">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          scroll={false}
          aria-current={item.active ? "true" : undefined}
          className={cx("flex h-9 flex-1 items-center justify-center rounded-full px-4 text-center font-medium whitespace-nowrap", item.active ? "bg-ink text-on-dark" : "text-muted hover:text-ink")}
        >
          {item.label}
        </Link>
      ))}
    </div>
  );
}

/** A filter chip with an optional count. */
export function ChipLink({ href, active, children, count }: { href: string; active: boolean; children: ReactNode; count?: number }) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className={cx("inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] whitespace-nowrap", active ? "border-ink bg-ink text-on-dark" : "border-line text-ink hover:border-ink")}
    >
      {children}
      {count != null && <span className={active ? "text-on-dark-muted" : "text-muted"}>{count}</span>}
    </Link>
  );
}

/** Underlined tabs, as on Clients & Projects and Settings. */
export function TabLinks({ items }: { items: { label: ReactNode; href: string; active: boolean; count?: number }[] }) {
  return (
    <nav className="mb-5 flex gap-6 overflow-x-auto border-b border-line text-sm">
      {items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={cx("-mb-px flex items-center gap-2 border-b-2 pt-1 pb-2.5 whitespace-nowrap", t.active ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink")}
        >
          {t.label}
          {t.count != null && <span className={cx("rounded-full px-1.5 text-[11px]", t.active ? "bg-ink text-on-dark" : "bg-sunken text-muted")}>{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** Completion bar: ink on a sunken track, rust under 50%. */
export function ProgressBar({ pct, tone }: { pct: number | null; tone?: "auto" | "ink" }) {
  const value = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className="h-1.5 w-full rounded-full bg-sunken">
      <div className={cx("h-1.5 rounded-full", tone !== "ink" && value < 50 ? "bg-low" : "bg-ink")} style={{ width: `${value}%` }} />
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-subtle bg-surface p-8 text-center">
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "green" | "red" }) {
  return (
    <div className="rounded-xl bg-sunken/60 p-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={cx("mt-0.5 text-lg font-semibold", tone === "green" && "text-good", tone === "red" && "text-bad")}>{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );
}

/** KPI tile with a big serif number (Clients & Projects, project page). */
export function Tile({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "red" | "amber" | "green" }) {
  return (
    <div className="rounded-xl bg-sunken/70 px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={cx("font-display mt-1 text-[32px] leading-none", tone === "red" ? "text-bad" : tone === "amber" ? "text-warn" : tone === "green" ? "text-good" : "text-ink")}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
    </div>
  );
}

/** A coloured dot before a task (urgency). */
export function Dot({ className }: { className: string }) {
  return <span aria-hidden className={cx("h-2 w-2 shrink-0 rounded-full", className)} />;
}

/** Server-rendered popup over the page; closing is a link back to the page underneath. */
export function Modal({ title, closeHref, children, width = "max-w-[620px]", footer }: { title: ReactNode; closeHref: string; children: ReactNode; width?: string; footer?: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:items-center">
      <Link href={closeHref} scroll={false} aria-label="Close" className="fixed inset-0 bg-[#3A3934]/70" />
      <div role="dialog" aria-modal="true" className={cx("relative my-8 w-full rounded-[20px] bg-surface shadow-2xl", width)}>
        <div className="flex items-center justify-between gap-3 px-6 pt-6">
          <h2 className="font-display text-[32px] leading-none text-ink">{title}</h2>
          <Link href={closeHref} scroll={false} aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-line text-lg text-ink hover:border-ink">
            ×
          </Link>
        </div>
        <div className="px-6 pt-5 pb-6">{children}</div>
        {footer}
      </div>
    </div>
  );
}
