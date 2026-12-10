import "server-only";
import { can, type CurrentUser } from "./auth";
import { currentWeekStart, reportsToApprove } from "./client-report-data";
import { db } from "./db";
import { DEADLINE_FOR_CREATOR, DEADLINE_TEXT, dateState, formatDue } from "./deadline-agreement";
import { dateDay, dayIn, isOpen, PIPELINE_STATUSES } from "./ops-metrics";
import { TIME_ZONE } from "./org";

// Inbox (UI handoff: Inbox.html). Built from what already happened, so nothing extra is stored per notification:
// reviews submitted to me and decisions on my work, @mentions in comments, tasks assigned to me, overdue reminders,
// reports waiting for approval and locked performance months. Everything newer than User.inboxReadAt is unread.

export type InboxKind = "review" | "mention" | "due" | "report" | "assigned" | "score" | "date";
export type InboxItem = { key: string; kind: InboxKind; who: string; text: string; at: Date; href: string; unread: boolean };

const WINDOW_DAYS = 30;
const LIMIT = 40;
const taskHref = (code: string) => `/ops/pipeline?task=${code}&month=all&scope=all`;
const shortDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quote = (s: string) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > 80 ? `${one.slice(0, 79)}…` : one;
};

/** 9:00 AM IST today, when the day's overdue reminders count as arriving. */
function reminderTime(now: Date): Date {
  const today = dayIn(now, TIME_ZONE);
  return new Date(`${today}T03:30:00Z`);
}

export async function loadInbox(user: CurrentUser, now = new Date()): Promise<InboxItem[]> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const first = user.name.split(/\s+/)[0] ?? user.name;
  const me = await db.user.findUnique({ where: { id: user.id }, select: { inboxReadAt: true } });
  const readAt = me?.inboxReadAt ?? null;

  const [submitted, decided, mentions, assigned, overdue, snapshots, reports, dateEvents, taskChanges] = await Promise.all([
    db.reviewRound.findMany({
      where: { submittedAt: { gte: since }, submittedById: { not: user.id }, task: { OR: [{ reviewerId: user.id }, { reviewerId: null, assignedById: user.id }] } },
      select: { id: true, round: true, submittedAt: true, submittedBy: { select: { name: true } }, task: { select: { code: true, title: true } } },
      orderBy: { submittedAt: "desc" },
      take: LIMIT,
    }),
    db.reviewRound.findMany({
      where: { decidedAt: { gte: since }, outcome: { not: null }, decidedById: { not: user.id }, task: { assigneeId: user.id } },
      select: { id: true, outcome: true, decidedAt: true, decidedBy: { select: { name: true } }, task: { select: { code: true, title: true } } },
      orderBy: { decidedAt: "desc" },
      take: LIMIT,
    }),
    db.taskComment.findMany({
      where: { createdAt: { gte: since }, userId: { not: user.id }, body: { contains: `@${first}`, mode: "insensitive" } },
      select: { id: true, body: true, createdAt: true, user: { select: { name: true } }, task: { select: { code: true, title: true } } },
      orderBy: { createdAt: "desc" },
      take: LIMIT,
    }),
    db.task.findMany({
      where: { assigneeId: user.id, assignedById: { not: user.id }, assignedDate: { gte: since } },
      select: { id: true, code: true, title: true, deadline: true, deadlineTime: true, assignedDate: true, dateAskedAt: true, dateAgreedAt: true, proposedAt: true, assignedBy: { select: { name: true } } },
      orderBy: { assignedDate: "desc" },
      take: LIMIT,
    }),
    db.task.findMany({
      where: { assigneeId: user.id, status: { in: PIPELINE_STATUSES.filter(isOpen) }, deadline: { lt: new Date(`${dayIn(now, TIME_ZONE)}T00:00:00Z`) } },
      select: { id: true, code: true, title: true, deadline: true },
      orderBy: { deadline: "asc" },
      take: 10,
    }),
    db.performanceSnapshot.findMany({ where: { userId: user.id, lockedAt: { gte: since } }, select: { id: true, month: true, score: true, tier: true, lockedAt: true } }),
    can(user, "clients.manage") ? reportsToApprove(now) : Promise.resolve(0),
    // Deadline agreement: the creator hears the assignee's answers, the assignee hears the creator's.
    db.taskEvent.findMany({
      where: {
        kind: "DEADLINE",
        createdAt: { gte: since },
        userId: { not: user.id },
        OR: [{ action: { in: DEADLINE_FOR_CREATOR }, task: { assignedById: user.id } }, { action: { notIn: DEADLINE_FOR_CREATOR }, task: { assigneeId: user.id } }],
      },
      select: { id: true, action: true, note: true, createdAt: true, user: { select: { name: true } }, task: { select: { code: true, title: true } } },
      orderBy: { createdAt: "desc" },
      take: LIMIT,
    }),
    // Changes to my task by someone else: the brief, a reopen, a cancel or a restore.
    db.taskEvent.findMany({
      where: { createdAt: { gte: since }, userId: { not: user.id }, task: { assigneeId: user.id }, OR: [{ kind: "BRIEF" }, { kind: "STATUS", action: { in: ["cancel", "restore", "revert"] } }] },
      select: { id: true, kind: true, action: true, note: true, createdAt: true, user: { select: { name: true } }, task: { select: { code: true, title: true } } },
      orderBy: { createdAt: "desc" },
      take: LIMIT,
    }),
  ]);

  const items: Omit<InboxItem, "unread">[] = [];
  for (const r of submitted)
    items.push({
      key: `sub-${r.id}`,
      kind: "review",
      who: r.submittedBy.name,
      text: `submitted ${r.task.title}${r.round > 1 ? ` (round ${r.round})` : ""} for your review`,
      at: r.submittedAt,
      href: taskHref(r.task.code),
    });
  const OUTCOME = { APPROVED: "approved", CHANGES: "requested changes on", CLIENT_REVIEW: "sent to client review:", INCOMPLETE: "marked incomplete:" } as const;
  for (const r of decided)
    items.push({ key: `dec-${r.id}`, kind: "review", who: r.decidedBy?.name ?? "A reviewer", text: `${OUTCOME[r.outcome!]} ${r.task.title}`, at: r.decidedAt!, href: taskHref(r.task.code) });
  for (const e of taskChanges)
    items.push({
      key: `chg-${e.id}`,
      kind: "assigned",
      who: e.user.name,
      text:
        e.kind === "BRIEF"
          ? `updated the brief of ${e.task.title}`
          : e.action === "cancel"
            ? `cancelled ${e.task.title}: "${quote(e.note ?? "")}"`
            : e.action === "revert"
              ? `reopened ${e.task.title}${e.note ? `: "${quote(e.note)}"` : ""}`
              : `restored ${e.task.title}`,
      at: e.createdAt,
      href: taskHref(e.task.code),
    });
  // "@Sam" must not catch "@Samson": the name has to end there.
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const mentionRe = new RegExp(`@(?:${esc(user.name)}|${esc(first)})(?![\\p{L}])`, "iu");
  for (const c of mentions.filter((m) => mentionRe.test(m.body))) items.push({ key: `men-${c.id}`, kind: "mention", who: c.user.name, text: `mentioned you on ${c.task.title}: "${quote(c.body)}"`, at: c.createdAt, href: taskHref(c.task.code) });
  for (const t of assigned) {
    const asking = dateState(t) === "ask";
    items.push({
      key: `asg-${t.id}`,
      kind: asking ? "date" : "assigned",
      who: t.assignedBy.name,
      text: asking ? `assigned you ${t.title}, due ${formatDue(t.deadline, t.deadlineTime)}. Confirm the date or propose another` : `assigned you ${t.title}${t.deadline ? ` (due ${shortDay(t.deadline)})` : ""}`,
      at: t.assignedDate,
      href: taskHref(t.code),
    });
  }
  for (const e of dateEvents) {
    const auto = e.action?.startsWith("auto_");
    items.push({
      key: `date-${e.id}`,
      kind: "date",
      who: auto ? "Deadline" : e.user.name,
      text: auto
        ? `${e.task.title}: ${e.action === "auto_confirm" ? `${e.user.name} didn't answer, so the deadline counts as confirmed` : `no answer within a working day, so ${e.note} was accepted`}`
        : `${DEADLINE_TEXT[e.action ?? ""] ?? "changed the deadline"} on ${e.task.title}${e.note ? `: ${e.note}` : ""}`,
      at: e.createdAt,
      href: taskHref(e.task.code),
    });
  }
  const remindAt = reminderTime(now);
  const today = dayIn(now, TIME_ZONE);
  for (const t of overdue) {
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dateDay(t.deadline!)}T00:00:00Z`)) / 86_400_000);
    items.push({ key: `due-${t.id}-${today}`, kind: "due", who: "Reminder", text: `${t.title} is ${plural(days, "day")} overdue`, at: remindAt <= now ? remindAt : now, href: taskHref(t.code) });
  }
  for (const s of snapshots) {
    const month = new Date(`${s.month}-01T00:00:00Z`).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });
    items.push({ key: `snap-${s.id}`, kind: "score", who: "Performance", text: `${month} is locked: ${s.score.toFixed(1)}, ${s.tier}`, at: s.lockedAt, href: `/performance?month=${s.month}` });
  }
  if (reports > 0) {
    const week = currentWeekStart(now);
    const drafted = new Date(Date.parse(`${week}T00:00:00Z`) + 5 * 86_400_000 + 12.5 * 3_600_000); // Friday 6 PM IST
    items.push({ key: `rep-${week}`, kind: "report", who: "Reports", text: `${plural(reports, "weekly client report")} ${reports === 1 ? "is" : "are"} ready for approval`, at: drafted, href: "/clients?tab=reports" });
  }
  return items
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, LIMIT)
    .map((i) => ({ ...i, unread: !readAt || i.at > readAt }));
}

export async function unreadCount(user: CurrentUser, now = new Date()): Promise<number> {
  return (await loadInbox(user, now)).filter((i) => i.unread).length;
}

/** "12 min ago", "3 h ago", "Today, 9:00 AM", "Thu", "1 Nov". */
export function whenLabel(at: Date, now = new Date()): string {
  const mins = Math.round((now.getTime() - at.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 6 * 60) return `${Math.round(mins / 60)} h ago`;
  const day = dayIn(at, TIME_ZONE);
  const time = at.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: TIME_ZONE }).toUpperCase();
  if (day === dayIn(now, TIME_ZONE)) return `Today, ${time}`;
  if (now.getTime() - at.getTime() < 6 * 86_400_000) return at.toLocaleDateString("en-GB", { weekday: "short", timeZone: TIME_ZONE });
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: TIME_ZONE });
}
