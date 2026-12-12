import Link from "next/link";
import { InlineAction } from "@/components/forms";
import { cx } from "@/components/ui";
import { minutesLabel, shiftLabel, shouldRemind, type DaySummary } from "@/lib/attendance";
import { TIME_ZONE } from "@/lib/org";
import { clockInAction, clockOutAction } from "@/app/(app)/attendance/actions";

const time = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: TIME_ZONE }).toUpperCase();

/**
 * Clock in / clock out at the top of every page (team request, Dec 2026). Clocking in is expected every working day:
 * from 30 minutes before the person's day starts until it ends, the bar asks for it in amber.
 */
export function AttendanceBar({ today, now }: { today: DaySummary; now: Date }) {
  const s = today;
  const remind = shouldRemind(s, now);
  const hours = s.shift ? `Your hours today: ${shiftLabel(s.shift)}` : "No working hours today";
  let text: string;
  // After a break, show when they came back, with the day's total.
  const current = s.sessions[s.sessions.length - 1];
  if (s.state === "in") text = `Clocked in since ${time(current?.inAt ?? s.firstIn!)} · ${minutesLabel(s.workedMinutes)} today${s.lateMinutes ? ` · started ${s.lateMinutes} min late` : ""}`;
  else if (s.state === "out") text = `Clocked out at ${time(s.lastOut!)} · ${minutesLabel(s.workedMinutes)} today${s.autoClosed ? " · you didn't clock out, so it closed at the end of your day" : ""}`;
  else if (s.missed) text = `You didn't clock in today. ${hours}.`;
  else if (remind) text = `Clock in to start your day. ${hours}.`;
  else text = `${hours}.`;
  return (
    <div
      role={remind ? "alert" : "status"}
      className={cx(
        "mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border px-4 py-2.5 text-[13px] print:hidden",
        remind ? "border-warn/40 bg-warn-tint text-ink" : "border-line bg-surface text-muted",
      )}
    >
      <span className={cx("min-w-0 flex-1", remind && "font-medium")}>{text}</span>
      <Link href="/attendance" className="text-[13px] text-muted underline-offset-2 hover:text-ink hover:underline">
        Attendance
      </Link>
      {s.state === "in" ? (
        <InlineAction action={clockOutAction} hidden={{}}>
          Clock out
        </InlineAction>
      ) : (
        <InlineAction action={clockInAction} hidden={{}} variant={remind || s.state === "not_in" ? "primary" : "secondary"}>
          {s.state === "out" ? "Clock in again" : s.state === "off" ? "Clock in anyway" : "Clock in"}
        </InlineAction>
      )}
    </div>
  );
}
