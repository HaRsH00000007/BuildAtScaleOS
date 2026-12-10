"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";
import { addWorkingDays, emptyCalendar, formatClock, hoursOn, leaveDays, parseHm, toHm, type CustomHoursRule } from "@/lib/work-clock";

// Time off and hours (UI handoff: Leave.html). One form with a "Time off | Different hours" switch. Time off lists the
// person's tasks due while they're away; each can be kept (its due date moves past the leave) or handed to anyone on
// the team, the lowest workload marked "suggested". They also pick who reviews for them while away.

type Task = { id: string; code: string; title: string; due: string };
type Person = { id: string; name: string; open: number };

const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const seg = (on: boolean) => cx("h-9 flex-1 rounded-full px-3 text-[13px] font-medium whitespace-nowrap", on ? "bg-ink text-on-dark" : "text-muted hover:text-ink");
const inputClass = "h-11 w-full rounded-[10px] border border-line bg-field px-3 text-sm text-ink outline-none focus:border-ink";
const labelClass = "flex flex-col gap-1.5 text-[13px] text-muted";

export function LeaveForm({
  action,
  today,
  tasks,
  people,
  me,
  holidays,
  workDays,
  standard,
  myHours,
  defaultBackup,
  startKind,
}: {
  action: (s: ActionState, f: FormData) => Promise<ActionState>;
  today: string;
  tasks: Task[];
  people: Person[];
  me: string;
  holidays: string[];
  workDays: number[];
  standard: { start: number; end: number };
  myHours: CustomHoursRule[];
  defaultBackup: string | null;
  startKind: "TIME_OFF" | "HOURS";
}) {
  const cal = useMemo(
    () => emptyCalendar("Asia/Kolkata", { holidays: new Set(holidays), workDays, standard, custom: new Map([[me, myHours]]) }),
    [holidays, workDays, standard, me, myHours],
  );
  const [kind, setKind] = useState(startKind);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [half, setHalf] = useState<"FULL" | "HALF">("FULL");
  // A half day's hours off; null = the first half of the person's hours that day.
  const [os, setOs] = useState<string | null>(null);
  const [oe, setOe] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [hs, setHs] = useState("11:00");
  const [he, setHe] = useState("19:00");
  const [hf, setHf] = useState(today);
  const [hu, setHu] = useState("");

  const single = from === to;
  const bad = !from || !to || to < from;
  const day = hoursOn(cal, me, from || today);
  const mid = day.start + Math.round((day.end - day.start) / 2);
  const offStart = os ?? toHm(day.start);
  const offEnd = oe ?? toHm(mid);
  const isHalf = single && half === "HALF";
  const offS = parseHm(offStart);
  const offE = parseHm(offEnd);
  const halfBad = isHalf && (!offStart || !offEnd || offE <= offS || offS < day.start || offE > day.end || (offS === day.start && offE === day.end));
  const span = isHalf ? { from, to, half: "HALF" as const, off: { start: offS, end: offE } } : { from, to, half: "FULL" as const };
  const n = bad ? 0 : leaveDays(cal, span);
  const back = bad ? from : addWorkingDays(cal, to, 1);
  const due = bad ? [] : tasks.filter((t) => t.due >= from && t.due <= back);
  const others = people.filter((p) => p.id !== me);
  const suggested = others.length ? others.reduce((a, b) => (b.open < a.open ? b : a)).id : null;
  // An end before the start is an overnight shift (8 PM to 2 AM).
  const hbad = !hs || !he || parseHm(he) === parseHm(hs) || !hf || (!!hu && hu < hf);
  const overnight = !hbad && parseHm(he) < parseHm(hs);
  const hlen = hbad ? 0 : (parseHm(he) - parseHm(hs) + (overnight ? 24 * 60 : 0)) / 60;
  const when = bad ? "" : single ? fmt(from) + (isHalf ? `, ${formatClock(offS)} to ${formatClock(offE)}` : "") : `${fmt(from)} to ${fmt(to)}`;

  return (
    <ActionForm action={action} className="flex flex-col">
      {() => (
        <>
          <input type="hidden" name="kind" value={kind} />
          <div className="flex flex-col gap-4 px-6 py-5">
            <div role="group" aria-label="What do you need" className="flex rounded-full bg-sunken p-1">
              <button type="button" aria-pressed={kind === "TIME_OFF"} className={seg(kind === "TIME_OFF")} onClick={() => setKind("TIME_OFF")}>
                Time off
              </button>
              <button type="button" aria-pressed={kind === "HOURS"} className={seg(kind === "HOURS")} onClick={() => setKind("HOURS")}>
                Different hours
              </button>
            </div>

            {kind === "HOURS" ? (
              <>
                <p className="text-[13px] text-muted">Need a different daily shift, for school runs, classes or a later start? Ask here. Once an admin approves, your clock counts only inside these hours.</p>
                <div className="grid grid-cols-2 gap-3">
                  <label className={labelClass}>
                    Start
                    <input type="time" name="start" value={hs} onChange={(e) => setHs(e.target.value)} className={inputClass} required />
                  </label>
                  <label className={labelClass}>
                    End
                    <input type="time" name="end" value={he} onChange={(e) => setHe(e.target.value)} className={inputClass} required />
                  </label>
                  <label className={labelClass}>
                    From
                    <input type="date" name="from" value={hf} onChange={(e) => setHf(e.target.value)} className={inputClass} required />
                  </label>
                  <label className={labelClass}>
                    Until (optional)
                    <input type="date" name="until" value={hu} min={hf} onChange={(e) => setHu(e.target.value)} className={inputClass} />
                  </label>
                </div>
                <p className="-mt-2 text-xs text-muted">Leave Until empty if this is ongoing. With an end date, you go back to your usual hours the day after.</p>
                {hbad ? (
                  <p role="alert" className="text-[13px] text-bad">
                    The start and end times can&apos;t be the same, pick a start date, and the end date can&apos;t be before it.
                  </p>
                ) : (
                  <p className="rounded-[10px] bg-sunken px-3 py-2.5 text-[13px] text-ink">
                    <b className="font-semibold">{hlen} h a day</b> · {formatClock(parseHm(hs))} to {formatClock(parseHm(he))}
                    {overnight ? " (next day)" : ""}
                    {hu ? `, ${fmt(hf)} to ${fmt(hu)} only` : ` from ${fmt(hf)}, ongoing`}. Standard hours are {formatClock(standard.start)} to {formatClock(standard.end)}.
                  </p>
                )}
                <label className={labelClass}>
                  Note for the admin (optional)
                  <textarea name="note" rows={3} placeholder="Why the change helps" className="rounded-[10px] border border-line bg-field p-2.5 text-sm text-ink outline-none focus:border-ink" />
                </label>
                <p className="text-[13px] text-muted">Your current hours stay until an admin approves.</p>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <label className={labelClass}>
                    First day off
                    <input
                      type="date"
                      name="from"
                      value={from}
                      onChange={(e) => {
                        setFrom(e.target.value);
                        if (to < e.target.value) setTo(e.target.value);
                        setOs(null); // hours differ by day: start again from that day's first half
                        setOe(null);
                      }}
                      className={inputClass}
                      required
                    />
                  </label>
                  <label className={labelClass}>
                    Last day off
                    <input type="date" name="to" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={inputClass} required />
                  </label>
                </div>
                {single && (
                  <div role="group" aria-label="How much of the day" className="flex rounded-full bg-sunken p-1">
                    {(
                      [
                        ["FULL", "Full day"],
                        ["HALF", "Half day"],
                      ] as const
                    ).map(([k, l]) => (
                      <button key={k} type="button" aria-pressed={half === k} className={seg(half === k)} onClick={() => setHalf(k)}>
                        {l}
                      </button>
                    ))}
                  </div>
                )}
                {isHalf && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <label className={labelClass}>
                        Off from
                        <input type="time" name="start" value={offStart} min={toHm(day.start)} max={toHm(day.end)} onChange={(e) => setOs(e.target.value)} className={inputClass} required />
                      </label>
                      <label className={labelClass}>
                        Off until
                        <input type="time" name="end" value={offEnd} min={toHm(day.start)} max={toHm(day.end)} onChange={(e) => setOe(e.target.value)} className={inputClass} required />
                      </label>
                    </div>
                    <p className="-mt-2 text-xs text-muted">
                      Your hours that day are {formatClock(day.start)} to {formatClock(day.end)}. Your clock pauses only for the hours you pick.
                    </p>
                  </>
                )}
                <input type="hidden" name="half" value={isHalf ? "HALF" : "FULL"} />
                {bad || halfBad ? (
                  <p role="alert" className="text-[13px] text-bad">
                    {bad
                      ? "The last day can't be before the first day."
                      : offE <= offS
                        ? "The end time must be after the start time."
                        : offS === day.start && offE === day.end
                          ? "Those hours are your whole day. Pick Full day instead."
                          : `Pick hours inside your working hours, ${formatClock(day.start)} to ${formatClock(day.end)}.`}
                  </p>
                ) : (
                  <p className="rounded-[10px] bg-sunken px-3 py-2.5 text-[13px] text-ink">
                    <b className="font-semibold">{n === 0.5 ? "Half a working day" : `${n} working day${n === 1 ? "" : "s"}`}</b> · {when}. Sundays and holidays don&apos;t count.
                  </p>
                )}
                <label className={labelClass}>
                  Note for the admin (optional)
                  <textarea name="note" rows={3} placeholder="Anything they should know" className="rounded-[10px] border border-line bg-field p-2.5 text-sm text-ink outline-none focus:border-ink" />
                </label>
                <div className="flex flex-col gap-2">
                  <h2 className="text-[15px] font-semibold text-ink">Your tasks due while you&apos;re away</h2>
                  <p className="text-[13px] text-muted">We suggest a plan for each. Hand a task to anyone on the team, not only the suggested person. The admin can change it when approving.</p>
                  {due.length ? (
                    <div className="overflow-hidden rounded-xl border border-line bg-surface px-3.5">
                      {due.map((t, i) => {
                        const cur = choices[t.id] ?? "keep";
                        return (
                          <div key={t.id} className={cx("flex flex-wrap items-center gap-x-3 gap-y-2 py-3", i > 0 && "border-t border-line-soft")}>
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span className="font-medium text-ink">{t.title}</span>
                              <span className="text-xs text-muted">
                                {t.code} · due {fmt(t.due)}
                              </span>
                            </div>
                            <label>
                              <span className="sr-only">Plan for {t.title}</span>
                              <select
                                name={`plan:${t.id}`}
                                value={cur}
                                onChange={(e) => setChoices({ ...choices, [t.id]: e.target.value })}
                                className="h-10 max-w-full rounded-lg border border-line bg-field px-2 text-[13px] text-ink"
                              >
                                <option value="keep">Keep it, due moves to {fmt(addWorkingDays(cal, t.due, Math.max(n, 1)))}</option>
                                {others.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    Hand to {p.name} ({p.open} open{p.id === suggested ? ", suggested" : ""})
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="rounded-xl border border-dashed border-line px-3.5 py-3 text-[13px] text-muted">Nothing of yours is due in these dates.</p>
                  )}
                  <label className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted">
                    Reviews sent to you while you&apos;re away go to
                    <select name="backupReviewerId" defaultValue={defaultBackup ?? ""} className="h-10 max-w-full rounded-lg border border-line bg-field px-2 text-[13px] text-ink">
                      {others.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="text-[13px] text-muted">Your clock keeps running until an admin approves. After approval it pauses for these days, and the plan above happens automatically.</p>
              </>
            )}
          </div>
          <div className="flex justify-end gap-2.5 border-t border-line bg-surface px-6 py-4">
            <Link href="/home" className={buttonClass("secondary")}>
              Cancel
            </Link>
            {(kind === "HOURS" ? hbad : bad || halfBad) ? (
              <button type="button" disabled className={buttonClass("primary")}>
                Send for approval
              </button>
            ) : (
              <SubmitButton>Send for approval</SubmitButton>
            )}
          </div>
        </>
      )}
    </ActionForm>
  );
}
