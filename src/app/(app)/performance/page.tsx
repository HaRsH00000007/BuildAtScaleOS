import { can, requirePermission } from "@/lib/auth";
import { cx, LinkButton } from "@/components/ui";
import { db } from "@/lib/db";
import { monthLabel } from "@/lib/format";
import { lockDayLabel, SCORE_TARGET, tierLabel, tierShort } from "@/lib/performance";
import { activeByPerson, liveMonth, loadScoreTasks, lockFinishedMonths, monthBoard, pickableMonths, scoreHistory } from "@/lib/performance-data";
import { readParams, type SearchParams } from "@/lib/url";
import { FilterForm } from "../ops/pipeline/pipeline-forms";
import { amendSnapshot } from "./actions";
import { AmendForm, PrintButton } from "./performance-forms";

// My performance (UI handoff: Performance.html): this month's balanced appraisal score and tier, where the points come
// from, month on month against the 80-point target, and the locked monthly snapshots. People see their own; holders of
// ops.performance can pick anyone, and admins (people.manage) can amend a locked month with a reason.

const selectClass = "h-9 rounded-[10px] border border-line bg-field px-2.5 text-[13px] text-ink outline-none hover:border-ink focus:border-ink";
const longMonth = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const shortMonth = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
const pct = (n: number | null) => (n == null ? "—" : `${Math.round(n)}%`);

export default async function PerformancePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requirePermission("ops.view");
  const params = await readParams(searchParams);
  const now = new Date();
  const live = liveMonth(now);
  const seeAll = can(user, "ops.performance");
  const canAmend = can(user, "people.manage");

  const people = await db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const personId = seeAll && params.person && people.some((p) => p.id === params.person) ? params.person : user.id;
  const person = people.find((p) => p.id === personId) ?? { id: user.id, name: user.name };
  const self = personId === user.id;

  const allTasks = await loadScoreTasks();
  await lockFinishedMonths(
    people.map((p) => p.id),
    allTasks,
    now,
  );
  const tasks = allTasks.filter((t) => t.assigneeId === personId);
  const months = pickableMonths(tasks, now);
  const month = params.month && months.includes(params.month) ? params.month : live;
  const history = await scoreHistory(personId, tasks, now, activeByPerson(tasks).get(personId) ?? 0);
  const row = history.find((h) => h.month === month);
  const board = await monthBoard(people, allTasks, month, now);
  const rank = board.findIndex((b) => b.userId === personId);
  const recent = history.slice(-6);
  // Extension requests (deadline agreement): later dates this person asked for in the month. Shown, not scored.
  const [y, m] = month.split("-").map(Number);
  const extensions = await db.taskEvent.count({
    where: {
      kind: "DEADLINE",
      action: { in: ["propose", "more_time"] },
      userId: personId,
      createdAt: { gte: new Date(`${month}-01T00:00:00+05:30`), lt: new Date(`${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, "0")}-01T00:00:00+05:30`) },
    },
  });

  return (
    <div className="mx-auto max-w-[1100px]">
      <header className="mb-6 flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <div className="text-[13px] text-muted">{self ? "Only you and admins can see this breakdown" : `Viewing ${person.name}'s breakdown`}</div>
          <h1 className="text-[40px] leading-[1.05] tracking-tight text-ink">{self ? "My performance" : person.name}</h1>
        </div>
        <FilterForm action="/performance" className="flex flex-wrap items-center gap-3 print:hidden">
          {seeAll && (
            <label className="flex items-center gap-1.5 text-[13px] text-muted">
              Person
              <select name="person" defaultValue={personId} className={selectClass}>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.id === user.id ? " (me)" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex items-center gap-1.5 text-[13px] text-muted">
            Month
            <select name="month" defaultValue={month} className={selectClass}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {longMonth(m)} {m === live ? "(live)" : "(locked)"}
                </option>
              ))}
            </select>
          </label>
        </FilterForm>
        <span className="print:hidden">
          <LinkButton href="/ops/pipeline?new=1">+ New task</LinkButton>
        </span>
      </header>

      {!row ? (
        <div className="rounded-2xl border border-dashed border-subtle bg-surface p-10 text-center">
          <p className="font-medium text-ink">No score for {longMonth(month)}</p>
          <p className="mt-1 text-sm text-muted">A score appears once {self ? "you have" : `${person.name} has`} work due in the month.</p>
        </div>
      ) : (
        <div className="mb-5 grid gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
          <section aria-label="Score" className="flex flex-col rounded-2xl bg-ink p-6 text-on-dark">
            <span className="text-[13px] text-on-dark-muted">Balanced appraisal score · {month === live ? new Date(`${month}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", timeZone: "UTC" }) : longMonth(month)}</span>
            <span className="font-display mt-3 text-[88px] leading-none">{row.score.toFixed(1)}</span>
            <span className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
              <span className="rounded-full bg-on-dark px-2.5 py-0.5 font-medium text-ink">
                {tierLabel(row.tier)}
              </span>
              {rank >= 0 && (
                <span className="text-on-dark-muted">
                  Rank {board.filter((b) => b.score > board[rank].score).length + 1} of {board.length}
                </span>
              )}
            </span>
            <span className="mt-auto pt-6 text-xs text-on-dark-muted">
              {row.state === "live"
                ? `Live until the end of ${shortMonth(month)}. Locks on ${lockDayLabel(month)}, 12:00 AM IST, and is saved as a snapshot.`
                : `Locked on ${lockDayLabel(month)} and saved as a snapshot.${row.amendReason ? ` Amended by ${row.amendedBy ?? "an admin"}: ${row.amendReason}` : ""}`}
            </span>
          </section>

          <section aria-labelledby="bd-h" className="rounded-2xl border border-line bg-surface p-6">
            <h2 id="bd-h" className="mb-4 text-[22px] text-ink">
              Where the points come from
            </h2>
            <div className="space-y-4">
              {row.parts.map((p) => (
                <div key={p.key}>
                  <div className="mb-1.5 flex items-baseline gap-3">
                    <span className="text-sm font-medium text-ink">{p.name}</span>
                    <span className="text-xs text-muted">{p.basis}</span>
                    <span className="ml-auto text-sm text-ink tabular-nums">
                      {p.pts.toFixed(1)} / {p.max}
                    </span>
                  </div>
                  <span className="block h-1.5 rounded-full bg-sunken">
                    <span className="block h-full rounded-full bg-ink" style={{ width: `${Math.round((p.pts / p.max) * 100)}%` }} />
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-t border-line-soft pt-3">
              <span className="flex-1 text-sm font-medium text-ink">Asked for more time</span>
              <span className="text-xs text-muted">
                {extensions === 0 ? "No requests" : extensions === 1 ? "1 request" : `${extensions} requests`} this month · shown, not scored
              </span>
            </div>
            {row.state === "locked" && row.amendReason && <p className="mt-4 text-xs text-warn">The total was amended after locking, so it may differ from the sum of the parts.</p>}
            <details className="mt-5 border-t border-line-soft pt-4">
              <summary className="cursor-pointer text-[13px] font-medium text-ink">How the score is calculated</summary>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">
                32 × completion rate + 33 × on-time rate + 15 × first-pass rate + speed (1 to 8 pts: 10 minus average working hours ÷ 15) + workload (7 pts up to 5 active tasks, minus 1.2 per extra) + review
                responsiveness (5 pts × share of reviews answered within 8 working hours). Tiers: 85+ Tier 1, 70+ Tier 2, 50+ Tier 3. A month counts the tasks due in it; on time means handed in by the due date and
                time, so a due date that passes while your work is under review never counts against you. On time means by the agreed deadline: the creator&rsquo;s date, or a new date they accepted. A version the reviewer marks incomplete doesn&rsquo;t count as delivered; the first complete one does. Times count only working hours (10 AM to 6 PM, Monday to Saturday, minus holidays and approved
                leave).
              </p>
            </details>
          </section>
        </div>
      )}

      <section aria-labelledby="tr-h" className="mb-5 rounded-2xl border border-line bg-surface p-6">
        <div className="mb-4 flex items-baseline gap-3">
          <h2 id="tr-h" className="text-[22px] text-ink">
            Month on month
          </h2>
          <span className="text-xs text-muted">dashed line = {SCORE_TARGET} pt target</span>
        </div>
        {recent.length === 0 ? (
          <p className="text-sm text-muted">No months scored yet.</p>
        ) : (
          <>
            <div className="relative flex h-[180px] items-end gap-3 border-b border-line">
              <span aria-hidden className="absolute inset-x-0 border-t border-dashed border-subtle" style={{ bottom: `${SCORE_TARGET * 0.8}%` }} />
              {recent.map((m) => (
                <div key={m.month} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                  <span className="text-xs text-ink tabular-nums">{m.score.toFixed(1)}</span>
                  <span className={cx("block w-full max-w-14 rounded-t-md", m.month === month ? "bg-ink" : "bg-[#B8B0A0]")} style={{ height: `${m.score * 0.8}%` }} />
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-3">
              {recent.map((m) => (
                <span key={m.month} className="flex-1 text-center text-xs text-muted">
                  {shortMonth(m.month)}
                </span>
              ))}
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="sn-h" className="rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-6 pt-5 pb-3">
          <h2 id="sn-h" className="text-[22px] text-ink">
            Monthly snapshots
          </h2>
          <span className="text-xs text-muted">Locked on the 1st. Only an admin can amend, with a reason that shows here.</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                {["Month", "Score", "Tier", "Done", "Late", "On time", "1st pass", "Avg hrs", "State"].map((h) => (
                  <th key={h} className="px-3 py-2 font-medium first:pl-6 last:pr-6">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...history].reverse().map((s) => (
                <tr key={s.month} className={cx("border-t border-line-soft align-top", s.month === month && "bg-selected")}>
                  <td className="px-3 py-3 pl-6 text-ink">{longMonth(s.month)}</td>
                  <td className="px-3 py-3 text-ink tabular-nums">{s.score.toFixed(1)}</td>
                  <td className="px-3 py-3 text-muted">{tierShort(s.tier)}</td>
                  <td className="px-3 py-3 text-muted tabular-nums">
                    {s.done}/{s.counted}
                  </td>
                  <td className="px-3 py-3 text-muted tabular-nums">{s.late}</td>
                  <td className="px-3 py-3 text-muted tabular-nums">{pct(s.onTimeRate)}</td>
                  <td className="px-3 py-3 text-muted tabular-nums">{pct(s.firstPassRate)}</td>
                  <td className="px-3 py-3 text-muted tabular-nums">{s.avgHours == null ? "—" : s.avgHours.toFixed(1)}</td>
                  <td className="px-3 py-3 pr-6 text-xs">
                    {s.state === "live" ? (
                      <span className="font-semibold text-warn">Live · locks {lockDayLabel(s.month)}</span>
                    ) : (
                      <div className="space-y-1">
                        <span className="font-semibold text-muted">Locked {lockDayLabel(s.month)}</span>
                        {s.amendReason && (
                          <p className="max-w-56 text-muted">
                            Amended by {s.amendedBy ?? "an admin"}: {s.amendReason}
                          </p>
                        )}
                        {canAmend && s.id && (
                          <div className="print:hidden">
                            <AmendForm action={amendSnapshot.bind(null, s.id)} score={s.score} />
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {history.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-6 py-6 text-center text-muted">
                    Nothing locked yet. {monthLabel(live)} locks on {lockDayLabel(live)}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end border-t border-line-soft px-6 py-4 print:hidden">
          <PrintButton />
        </div>
      </section>
    </div>
  );
}
