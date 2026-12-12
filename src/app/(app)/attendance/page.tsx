import Link from "next/link";
import { Avatar, Badge, cx, PageHeader, TabLinks } from "@/components/ui";
import { ATTENDANCE_START, minutesLabel, shiftLabel, type DaySummary } from "@/lib/attendance";
import { attendanceRange } from "@/lib/attendance-data";
import { can, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { TIME_ZONE } from "@/lib/org";
import { readParams, withParams, type SearchParams } from "@/lib/url";
import { addDays, calendarDay, isWorkingDay, leaveOn, type WorkCalendar } from "@/lib/work-clock";
import { loadWorkCalendar } from "@/lib/work-calendar";

// Attendance (team request, Dec 2026): everyone sees their own month; admins (people.manage) also see the whole team
// for a day and anyone's month. Expected hours come from the work clock: custom hours, half days, holidays, leave.

const time = (d: Date | null) => (d ? d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: TIME_ZONE }).toUpperCase() : "—");
const MONTH = /^\d{4}-\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function offReason(cal: WorkCalendar, userId: string, day: string): string {
  if (cal.holidays.has(day)) return "Holiday";
  if (leaveOn(cal, userId, day)) return "On leave";
  return isWorkingDay(cal, day) ? "Day off" : "Weekly off";
}

function Notes({ s, cal, userId, today }: { s: DaySummary; cal: WorkCalendar; userId: string; today: string }) {
  const items: React.ReactNode[] = [];
  if (!s.shift && s.state === "off") items.push(<span key="off" className="text-muted">{offReason(cal, userId, s.day)}</span>);
  if (!s.shift && s.state !== "off") items.push(<Badge key="extra" tone="blue">Extra day</Badge>);
  if (s.missed) items.push(<Badge key="m" tone="red">Missed</Badge>);
  if (s.lateMinutes) items.push(<Badge key="l" tone="amber">{`Late ${s.lateMinutes} min`}</Badge>);
  if (s.earlyMinutes) items.push(<Badge key="e" tone="amber">{`Left ${s.earlyMinutes} min early`}</Badge>);
  if (s.autoClosed) items.push(<Badge key="a" tone="slate">No clock-out</Badge>);
  const half = leaveOn(cal, userId, s.day);
  if (s.shift && half) items.push(<span key="h" className="text-muted">Half day</span>);
  return <span className="flex flex-wrap items-center gap-1.5">{items.length ? items : <span className="text-muted">—</span>}</span>;
}

/** Every clock-in of the day, so a break and a second clock-in show (team test, Dec 2026). */
function Sessions({ s }: { s: DaySummary }) {
  if (s.sessions.length < 2) return null;
  return (
    <span className="mt-0.5 block text-xs text-muted">
      {s.sessions.map((x) => `${time(x.inAt)} to ${x.outAt ? time(x.outAt) : "now"}`).join(" · ")}
    </span>
  );
}

const th = "px-3 py-2.5 text-left text-xs font-medium text-muted";
const td = "px-3 py-2.5 align-middle";

export default async function AttendancePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const admin = can(user, "people.manage");
  const params = await readParams(searchParams);
  const now = new Date();
  const today = calendarDay(now, TIME_ZONE);
  const cal = await loadWorkCalendar();
  const people = admin ? await db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }) : [];
  const view = admin && params.view === "team" ? "team" : "month";
  const tabs = admin ? (
    <TabLinks
      items={[
        { label: "Month", href: withParams("/attendance", {}, { person: params.person }), active: view === "month" },
        { label: "Team today", href: withParams("/attendance", {}, { view: "team" }), active: view === "team" },
      ]}
    />
  ) : null;

  if (view === "team") {
    const day = params.day && DAY.test(params.day) && params.day <= today ? params.day : today;
    const rows = await attendanceRange(cal, people.map((p) => p.id), day, day, now);
    const byId = new Map(rows.map((r) => [r.userId, r.days[0]!]));
    const working = people.filter((p) => byId.get(p.id)!.shift);
    const inNow = people.filter((p) => byId.get(p.id)!.state === "in").length;
    const notIn = working.filter((p) => byId.get(p.id)!.state === "not_in").length;
    return (
      <div className="mx-auto max-w-[1100px]">
        <PageHeader title="Attendance" subtitle={`${formatDate(new Date(`${day}T00:00:00Z`))} · ${inNow} in now · ${notIn} of ${working.length} working today not clocked in`} />
        {tabs}
        <div className="mb-3 flex items-center gap-3 text-[13px]">
          <Link href={withParams("/attendance", {}, { view: "team", day: addDays(day, -1) })} className="text-ink underline underline-offset-2">
            ← Previous day
          </Link>
          {day < today && (
            <Link href={withParams("/attendance", {}, { view: "team", day: addDays(day, 1) })} className="text-ink underline underline-offset-2">
              Next day →
            </Link>
          )}
        </div>
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-line">
              <tr>
                <th className={th}>Person</th>
                <th className={th}>Hours</th>
                <th className={th}>In</th>
                <th className={th}>Out</th>
                <th className={th}>Worked</th>
                <th className={th}>Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {people.map((p) => {
                const s = byId.get(p.id)!;
                return (
                  <tr key={p.id}>
                    <td className={td}>
                      <Link href={withParams("/attendance", {}, { person: p.id })} className="flex items-center gap-2 font-medium text-ink hover:underline">
                        <Avatar name={p.name} size="sm" /> {p.name}
                      </Link>
                    </td>
                    <td className={cx(td, "text-muted")}>{s.shift ? shiftLabel(s.shift) : "—"}</td>
                    <td className={td}>
                      {time(s.firstIn)}
                      <Sessions s={s} />
                    </td>
                    <td className={td}>{s.state === "in" ? <span className="text-good">In now</span> : time(s.lastOut)}</td>
                    <td className={td}>{s.workedMinutes ? minutesLabel(s.workedMinutes) : "—"}</td>
                    <td className={td}>
                      <Notes s={s} cal={cal} userId={p.id} today={today} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Month view: mine, or (admins) anyone's.
  const person = admin && params.person && people.some((p) => p.id === params.person) ? people.find((p) => p.id === params.person)! : { id: user.id, name: user.name };
  const thisMonth = today.slice(0, 7);
  const month = params.month && MONTH.test(params.month) && params.month <= thisMonth ? params.month : thisMonth;
  const first = `${month}-01`;
  const lastOfMonth = addDays(`${addDays(first, 32).slice(0, 7)}-01`, -1);
  const last = lastOfMonth < today ? lastOfMonth : today;
  const [{ days }] = await attendanceRange(cal, [person.id], first, last, now);
  const shown = [...days!].reverse();
  // Working days count from attendance going live (earlier days were never tracked).
  const working = days!.filter((d) => d.shift && d.day >= ATTENDANCE_START && (d.day < today || d.state !== "not_in"));
  const totals = {
    present: working.filter((d) => d.state !== "not_in").length,
    late: days!.filter((d) => d.lateMinutes).length,
    missed: days!.filter((d) => d.missed).length,
    worked: days!.reduce((s, d) => s + d.workedMinutes, 0),
  };
  const prevMonth = addDays(first, -1).slice(0, 7);
  const nextMonth = addDays(lastOfMonth, 1).slice(0, 7);
  const monthName = new Date(`${first}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const here = (o: Record<string, string | undefined>) => withParams("/attendance", { person: person.id === user.id ? undefined : person.id, month }, o);

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader
        title={person.id === user.id ? "My attendance" : `${person.name}'s attendance`}
        subtitle={`${monthName} · present ${totals.present} of ${working.length} working days · ${totals.late} late · ${totals.missed} missed · ${minutesLabel(totals.worked)} worked`}
      />
      {tabs}
      <div className="mb-3 flex flex-wrap items-center gap-3 text-[13px]">
        <Link href={here({ month: prevMonth })} className="text-ink underline underline-offset-2">
          ← {new Date(`${prevMonth}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })}
        </Link>
        {month < thisMonth && (
          <Link href={here({ month: nextMonth })} className="text-ink underline underline-offset-2">
            {new Date(`${nextMonth}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })} →
          </Link>
        )}
        {admin && (
          <form action="/attendance" className="ml-auto flex items-center gap-2">
            <input type="hidden" name="month" value={month} />
            <label className="sr-only" htmlFor="person">
              Person
            </label>
            <select id="person" name="person" defaultValue={person.id} className="h-9 rounded-[10px] border border-line bg-field px-2 text-[13px]">
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button className="h-9 rounded-[10px] border border-line bg-field px-3 text-[13px] font-medium text-ink hover:border-ink">Show</button>
          </form>
        )}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-line">
            <tr>
              <th className={th}>Date</th>
              <th className={th}>Hours</th>
              <th className={th}>In</th>
              <th className={th}>Out</th>
              <th className={th}>Worked</th>
              <th className={th}>Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {shown.map((s) => (
              <tr key={s.day} className={cx(!s.shift && s.state === "off" && "bg-sunken/40")}>
                <td className={cx(td, "whitespace-nowrap font-medium text-ink")}>{formatDate(new Date(`${s.day}T00:00:00Z`))}</td>
                <td className={cx(td, "text-muted")}>{s.shift ? shiftLabel(s.shift) : "—"}</td>
                <td className={td}>
                  {time(s.firstIn)}
                  <Sessions s={s} />
                </td>
                <td className={td}>{s.state === "in" ? <span className="text-good">In now</span> : time(s.lastOut)}</td>
                <td className={td}>{s.workedMinutes ? minutesLabel(s.workedMinutes) : "—"}</td>
                <td className={td}>
                  <Notes s={s} cal={cal} userId={person.id} today={today} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">
        Your hours follow Settings: standard or custom hours, holidays and approved leave (a half day moves your start or end). Late or early counts after 10 minutes. If you forget to clock out, it closes at the end of your day.
      </p>
    </div>
  );
}
