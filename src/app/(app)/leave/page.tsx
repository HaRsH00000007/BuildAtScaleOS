import Link from "next/link";
import { InlineAction } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { daysLabel, openTaskCounts, PLANNABLE, rangeLabel } from "@/lib/leave";
import { dateDay } from "@/lib/ops-metrics";
import { todayUtc } from "@/lib/org";
import { readParams, type SearchParams } from "@/lib/url";
import { loadWorkCalendar } from "@/lib/work-calendar";
import { formatClock, leaveDays, parseHm } from "@/lib/work-clock";
import { requestLeave, withdrawLeave } from "./actions";
import { LeaveForm } from "./leave-form";

// Time off and hours (UI handoff: Leave.html, MLeave.html). Opened from Profile, and from the grey line at the end of
// Home. Members see only their own requests here, never anyone's leave history.

const STATUS_TEXT = { PENDING: "Waiting for approval", APPROVED: "Approved", DECLINED: "Declined" } as const;

export default async function LeavePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const today = dateDay(todayUtc());
  const [cal, tasks, people, counts, mine, admins] = await Promise.all([
    loadWorkCalendar(),
    db.task.findMany({ where: { assigneeId: user.id, status: { in: PLANNABLE }, deadline: { gte: new Date(`${today}T00:00:00Z`) } }, orderBy: { deadline: "asc" }, select: { id: true, code: true, title: true, deadline: true } }),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, managerId: true } }),
    openTaskCounts(),
    db.leaveRequest.findMany({ where: { userId: user.id, OR: [{ status: "PENDING" }, { toDate: { gte: new Date(`${today}T00:00:00Z`) } }, { toDate: null }] }, orderBy: { fromDate: "asc" } }),
    db.user.findMany({ where: { status: "ACTIVE", role: { permissions: { has: "settings.manage" } } }, orderBy: { name: "asc" }, select: { name: true } }),
  ]);
  const approver = admins.length ? admins.map((a) => a.name.split(" ")[0]).join(" or ") : "an admin";
  const sent = params.sent ? mine.find((r) => r.id === params.sent) : undefined;
  const me = people.find((p) => p.id === user.id);
  const defaultBackup = me?.managerId && me.managerId !== user.id ? me.managerId : (people.find((p) => p.id !== user.id)?.id ?? null);

  const describe = (r: (typeof mine)[number]) =>
    r.kind === "HOURS"
      ? `Different hours: ${formatClock(parseHm(r.startTime ?? "10:00"))} to ${formatClock(parseHm(r.endTime ?? "18:00"))}, ${r.toDate ? `${rangeLabel({ from: dateDay(r.fromDate), to: dateDay(r.toDate), half: "FULL" })} only` : `from ${rangeLabel({ from: dateDay(r.fromDate), to: dateDay(r.fromDate), half: "FULL" })}, ongoing`}`
      : (() => {
          const l = { from: dateDay(r.fromDate), to: dateDay(r.toDate ?? r.fromDate), half: r.half };
          return `${rangeLabel(l)} · ${daysLabel(leaveDays(cal, l))}`;
        })();

  return (
    <div className="mx-auto flex max-w-[640px] flex-col gap-4">
      <section aria-labelledby="lv-h" className="overflow-hidden rounded-[18px] border border-line bg-cream">
        <div className="flex items-center gap-3 border-b border-line bg-surface px-6 py-4">
          <h1 id="lv-h" className="flex-1 text-lg font-semibold text-ink">
            Time off and hours
          </h1>
          <Link href="/home" aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-sunken">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </Link>
        </div>
        {sent ? (
          <div className="flex flex-col gap-3 px-6 py-6">
            <h2 className="font-display text-[30px] text-ink">Sent for approval</h2>
            <p className="leading-relaxed text-ink">
              Your {sent.kind === "HOURS" ? "request" : "leave"} for <b className="font-semibold">{describe(sent)}</b> is with {approver}.
            </p>
            <p className="text-[13px] leading-relaxed text-muted">
              {sent.kind === "HOURS" ? "Until then your clock keeps using your current hours." : "Until then your clock keeps running and nothing is reassigned."}
            </p>
            <div className="flex flex-wrap gap-2.5">
              <Link href="/home" className={buttonClass("primary")}>
                Back to Home
              </Link>
              <Link href="/leave" className={buttonClass("secondary")}>
                Make another request
              </Link>
            </div>
          </div>
        ) : (
          <LeaveForm
            action={requestLeave}
            today={today}
            tasks={tasks.map((t) => ({ id: t.id, code: t.code, title: t.title, due: dateDay(t.deadline!) }))}
            people={people.map((p) => ({ id: p.id, name: p.name, open: counts.get(p.id) ?? 0 }))}
            me={user.id}
            holidays={[...cal.holidays]}
            workDays={cal.workDays}
            standard={cal.standard}
            defaultBackup={defaultBackup}
            startKind={params.kind === "hours" ? "HOURS" : "TIME_OFF"}
          />
        )}
      </section>
      {mine.length > 0 && (
        <section aria-labelledby="my-h" className="rounded-2xl border border-line bg-surface p-5">
          <h2 id="my-h" className="mb-3 text-[15px] font-semibold text-ink">
            Your requests
          </h2>
          <ul className="divide-y divide-line-soft text-sm">
            {mine.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <span className="min-w-0 flex-1 text-ink">{describe(r)}</span>
                <span className={cx("text-xs font-medium", r.status === "APPROVED" ? "text-good" : r.status === "DECLINED" ? "text-bad" : "text-warn")}>{STATUS_TEXT[r.status]}</span>
                {r.status === "PENDING" && (
                  <InlineAction action={withdrawLeave} hidden={{ id: r.id }} variant="ghost" confirm="Withdraw this request?">
                    Withdraw
                  </InlineAction>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
