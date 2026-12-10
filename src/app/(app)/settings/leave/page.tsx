import Link from "next/link";
import { InlineAction, SubmitButton } from "@/components/forms";
import { Avatar, cx } from "@/components/ui";
import { requirePermission } from "@/lib/auth";
import { otherAdminExists } from "@/lib/admins";
import { db } from "@/lib/db";
import { daysLabel, fmtDay, openTaskCounts, rangeLabel, restoreReviewersAfterLeave, shiftDays, suggestedPerson, tasksDueWhileAway, type LeaveDates } from "@/lib/leave";
import { dateDay } from "@/lib/ops-metrics";
import { todayUtc } from "@/lib/org";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { loadWorkCalendar } from "@/lib/work-calendar";
import { addWorkingDays, formatClock, leaveDays, leaveSpanOf, parseHm } from "@/lib/work-clock";
import { approveLeaveRequest, declineLeaveRequest, undoLeaveRequest } from "../../leave/actions";

// Leave and hours (UI handoff: LeaveRequests.html). Admins only. Approve or decline time off and different-hours
// requests (with Undo), then the leave archive: every approved leave, filtered by person and year, with yearly totals.
// A person's clock pauses only after approval. Members never see this page or anyone's totals.

const when = (d: Date) => d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const hoursText = (s: string | null, e: string | null) => `${formatClock(parseHm(s ?? "10:00"))} to ${formatClock(parseHm(e ?? "18:00"))}${parseHm(e ?? "18:00") < parseHm(s ?? "10:00") ? " (next day)" : ""}`;
const selectClass = "h-10 max-w-full rounded-lg border border-line bg-field px-2 text-[13px] text-ink";

export default async function LeaveRequestsPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await requirePermission("settings.manage");
  // Once there is a second admin, an admin's own request goes to the other one.
  const ownToOther = await otherAdminExists(me.id, "settings.manage");
  const params = await readParams(searchParams);
  await restoreReviewersAfterLeave();
  const today = dateDay(todayUtc());
  const recentCutoff = new Date(Date.now() - 30 * 86_400_000);
  const [cal, people, counts, pending, recent, approvedAll] = await Promise.all([
    loadWorkCalendar(),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    openTaskCounts(),
    db.leaveRequest.findMany({ where: { status: "PENDING" }, orderBy: { createdAt: "asc" }, include: { user: { select: { name: true } }, backupReviewer: { select: { name: true } } } }),
    db.leaveRequest.findMany({ where: { status: { not: "PENDING" }, decidedAt: { gte: recentCutoff } }, orderBy: { decidedAt: "desc" }, include: { user: { select: { name: true } }, backupReviewer: { select: { name: true } }, decidedBy: { select: { name: true } } } }),
    db.leaveRequest.findMany({ where: { kind: "TIME_OFF", status: "APPROVED" }, orderBy: { fromDate: "desc" }, include: { user: { select: { id: true, name: true } } } }),
  ]);
  const name = new Map(people.map((p) => [p.id, p.name]));
  const pendingTimeOff = await Promise.all(
    pending
      .filter((r) => r.kind === "TIME_OFF")
      .map(async (r) => {
        const l: LeaveDates = leaveSpanOf(r);
        return { r, l, tasks: await tasksDueWhileAway(r.userId, l, cal) };
      }),
  );
  const pendingHours = pending.filter((r) => r.kind === "HOURS");

  // Archive
  const years = [...new Set([today.slice(0, 4), ...approvedAll.map((r) => dateDay(r.fromDate).slice(0, 4))])].sort().reverse();
  const year = params.year && years.includes(params.year) ? params.year : today.slice(0, 4);
  const person = params.person && name.has(params.person) ? params.person : "";
  const inYear = approvedAll.filter((r) => dateDay(r.fromDate).slice(0, 4) === year);
  const span = (r: (typeof approvedAll)[number]): LeaveDates => leaveSpanOf(r);
  const shown = inYear.filter((r) => !person || r.userId === person);
  const totals = [...new Set(inYear.map((r) => r.userId))]
    .filter((id) => !person || id === person)
    .map((id) => {
      const rows = inYear.filter((r) => r.userId === id);
      return { id, name: name.get(id) ?? rows[0]!.user.name, days: rows.reduce((s, r) => s + leaveDays(cal, span(r)), 0), times: rows.length };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const sum = shown.reduce((s, r) => s + leaveDays(cal, span(r)), 0);
  const here = (o: Record<string, string | undefined>) => withParams("/settings/leave", { year, person: person || undefined }, o);

  return (
    <div className="mx-auto flex max-w-[1000px] flex-col gap-5">
      <Link href="/settings?tab=hours" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <path d="M15 6l-6 6 6 6" />
        </svg>
        Settings
      </Link>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[40px] leading-[1.05] tracking-tight text-ink">Leave and hours</h1>
          <p className="mt-2 max-w-[640px] text-sm text-muted">
            Admins only. Approve time off and different-hours requests, then look back at everyone&apos;s leave in the archive below. A person&apos;s clock pauses only after you approve.
          </p>
        </div>
        <span className={cx("rounded-full px-3 py-1 text-[13px] font-medium", pending.length ? "bg-warn-tint text-warn" : "bg-good-tint text-good")}>{pending.length ? `${pending.length} waiting` : "All done"}</span>
      </header>

      {pendingTimeOff.map(({ r, l, tasks }) => {
        const n = leaveDays(cal, l);
        const suggested = suggestedPerson(people, counts, r.userId);
        const plan = (r.plan ?? {}) as Record<string, string>;
        return (
          <article key={r.id} className="rounded-2xl border border-line bg-surface p-5">
            <form>
              <input type="hidden" name="id" value={r.id} />
              <div className="flex items-center gap-3">
                <Avatar name={r.user.name} />
                <div className="flex min-w-0 flex-col">
                  <span className="font-semibold text-ink">
                    {r.user.name} · {rangeLabel(l)}
                  </span>
                  <span className="text-[13px] text-muted">
                    {daysLabel(n)} · sent {when(r.createdAt)}
                  </span>
                </div>
              </div>
              {r.note && <p className="mt-3 text-sm text-ink">&ldquo;{r.note}&rdquo;</p>}
              {tasks.length ? (
                <div className="mt-3 rounded-xl border border-line-soft bg-cream/60 px-3.5 py-2">
                  <span className="text-[13px] text-muted">Their tasks due in this time. Change any plan; you can hand a task to anyone.</span>
                  {tasks.map((t) => {
                    const keepTo = addWorkingDays(cal, dateDay(t.deadline!), shiftDays(cal, l));
                    const cur = plan[t.id] ?? "keep";
                    return (
                      <div key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-soft py-2.5 first-of-type:border-t-0">
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="font-medium text-ink">{t.title}</span>
                          <span className="text-xs text-muted">
                            {t.code} · due {fmtDay(dateDay(t.deadline!))}
                          </span>
                        </div>
                        <label>
                          <span className="sr-only">Plan for {t.title}</span>
                          <select name={`plan:${t.id}`} defaultValue={cur} className={selectClass}>
                            <option value="keep">Keep it, due moves to {fmtDay(keepTo)}</option>
                            {people
                              .filter((p) => p.id !== r.userId)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  Hand to {p.name} ({counts.get(p.id) ?? 0} open{p.id === suggested ? ", suggested" : ""})
                                </option>
                              ))}
                          </select>
                        </label>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-3 text-[13px] text-muted">No tasks due in this time.</p>
              )}
              <p className="mt-3 text-[13px] text-muted">{r.backupReviewer ? `Reviews go to ${r.backupReviewer.name} while they're away.` : "No backup reviewer picked: reviews keep waiting on them."}</p>
              {r.userId === me.id && ownToOther ? (
                <p className="mt-4 text-right text-[13px] text-muted">Your own request: another admin approves it.</p>
              ) : (
              <div className="mt-4 flex justify-end gap-2">
                <button formAction={declineLeaveRequest} className="h-10 rounded-[10px] border border-line bg-field px-4 text-sm font-medium text-ink hover:border-ink">
                  Decline
                </button>
                <button formAction={approveLeaveRequest} className="h-10 rounded-[10px] bg-ink px-4 text-sm font-medium text-on-dark">
                  Approve
                </button>
              </div>
              )}
            </form>
          </article>
        );
      })}

      {pendingHours.map((r) => (
        <article key={r.id} className="rounded-2xl border border-line bg-surface p-5">
          <div className="flex items-center gap-3">
            <Avatar name={r.user.name} />
            <div className="flex min-w-0 flex-col">
              <span className="font-semibold text-ink">
                {r.user.name} · different hours: {hoursText(r.startTime, r.endTime)}
              </span>
              <span className="text-[13px] text-muted">
                {r.toDate ? `${fmtDay(dateDay(r.fromDate))} to ${fmtDay(dateDay(r.toDate))} only` : `from ${fmtDay(dateDay(r.fromDate))}, ongoing`} · now {formatClock(cal.standard.start)} to {formatClock(cal.standard.end)} · sent {when(r.createdAt)}
              </span>
            </div>
          </div>
          {r.note && <p className="mt-3 text-sm text-ink">&ldquo;{r.note}&rdquo;</p>}
          {r.userId === me.id && ownToOther ? (
            <p className="mt-4 text-right text-[13px] text-muted">Your own request: another admin approves it.</p>
          ) : (
          <div className="mt-4 flex justify-end gap-2">
            <InlineAction action={declineLeaveRequest} hidden={{ id: r.id }}>
              Decline
            </InlineAction>
            <InlineAction action={approveLeaveRequest} hidden={{ id: r.id }} variant="primary">
              Approve
            </InlineAction>
          </div>
          )}
        </article>
      ))}

      {pending.length === 0 && <p className="rounded-2xl border border-dashed border-line px-5 py-4 text-sm text-muted">No requests waiting.</p>}

      {recent.length > 0 && (
        <section aria-labelledby="rc-h" className="rounded-2xl border border-line bg-surface p-5">
          <h2 id="rc-h" className="mb-1 text-[15px] font-semibold text-ink">
            Recently decided
          </h2>
          <p className="mb-2 text-[13px] text-muted">The last 30 days. Undo sends a request back to waiting and puts back what approving changed.</p>
          <ul className="divide-y divide-line-soft text-sm">
            {recent.map((r) => {
              const l = leaveSpanOf(r);
              const what = r.kind === "HOURS" ? `different hours: ${hoursText(r.startTime, r.endTime)}, ${r.toDate ? `${fmtDay(l.from)} to ${fmtDay(l.to)} only` : `from ${fmtDay(l.from)}, ongoing`}` : `${rangeLabel(l)} · ${daysLabel(leaveDays(cal, l))}`;
              const applied = (r.applied ?? {}) as { tasks?: { handedTo: string | null }[]; reviewers?: unknown[] };
              const handed = applied.tasks?.filter((t) => t.handedTo).length ?? 0;
              const moved = (applied.tasks?.length ?? 0) - handed;
              const result =
                r.status === "DECLINED"
                  ? `${r.user.name} keeps working as usual.`
                  : r.kind === "HOURS"
                    ? `${r.user.name}'s clock uses these hours; it shows in Settings, Custom hours.`
                    : `${r.user.name}'s clock pauses for ${rangeLabel(l)}.${moved ? ` ${moved} due date${moved === 1 ? "" : "s"} moved.` : ""}${handed ? ` ${handed} task${handed === 1 ? "" : "s"} handed over.` : ""}${r.backupReviewer ? ` Reviews go to ${r.backupReviewer.name}.` : ""}`;
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-ink">
                      <b className={cx("font-semibold", r.status === "APPROVED" ? "text-good" : "text-bad")}>{r.status === "APPROVED" ? "Approved." : "Declined."}</b> {r.user.name} · {what}
                    </div>
                    <div className="text-xs text-muted">
                      {result} {r.decidedBy && `By ${r.decidedBy.name}, ${when(r.decidedAt!)}.`}
                    </div>
                  </div>
                  <InlineAction action={undoLeaveRequest} hidden={{ id: r.id }} variant="ghost">
                    Undo
                  </InlineAction>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="ar-h" className="rounded-2xl border border-line bg-surface p-5">
        <form action="/settings/leave" className="mb-4 flex flex-wrap items-end gap-3">
          <div className="mr-auto flex flex-col">
            <h2 id="ar-h" className="text-[22px] text-ink">
              Leave archive
            </h2>
            <span className="text-[13px] text-muted">Admins only. Every approved leave is kept here.</span>
          </div>
          <label className="flex flex-col gap-1 text-[13px] text-muted">
            Person
            <select name="person" defaultValue={person} className={selectClass}>
              <option value="">Everyone</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[13px] text-muted">
            Year
            <select name="year" defaultValue={year} className={selectClass}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <SubmitButton variant="secondary" size="sm">
            Show
          </SubmitButton>
        </form>
        {totals.length > 0 && (
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {totals.map((t) => (
              <Link key={t.id} href={here({ person: t.id })} className={cx("flex flex-col rounded-xl border px-3 py-2.5", person === t.id ? "border-ink bg-selected" : "border-line-soft bg-cream/60 hover:border-ink")}>
                <span className="text-[13px] text-muted">{t.name}</span>
                <span className="font-display text-[26px] leading-tight text-ink">{t.days === 0.5 ? "0.5" : t.days}</span>
                <span className="text-xs text-muted">
                  working days · {t.times} time{t.times === 1 ? "" : "s"}
                </span>
              </Link>
            ))}
          </div>
        )}
        <span className="text-[13px] text-muted">
          {shown.length} leave{shown.length === 1 ? "" : "s"} · {sum} working day{sum === 1 ? "" : "s"} in {year}
          {person && (
            <>
              {" · "}
              <Link href={here({ person: undefined })} className="text-ink underline underline-offset-2">
                Show everyone
              </Link>
            </>
          )}
        </span>
        {shown.length ? (
          <div className="mt-2 divide-y divide-line-soft text-sm">
            {shown.map((r) => {
              const l = span(r);
              return (
                <div key={r.id} className="grid grid-cols-[1fr_auto] gap-x-3 py-2.5 sm:grid-cols-[160px_1fr_120px_90px]">
                  <span className="font-medium text-ink">{r.user.name}</span>
                  <span className="text-ink">{rangeLabel(l)}</span>
                  <span className="text-muted">{daysLabel(leaveDays(cal, l))}</span>
                  <span className="text-muted">{l.from > today ? "Upcoming" : "Taken"}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted">No leave in this year for this person.</p>
        )}
        <p className="mt-4 text-xs text-muted">Members never see this list or anyone&apos;s totals. Home only shows who is off today.</p>
      </section>
    </div>
  );
}
