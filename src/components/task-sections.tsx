import type { ReactNode } from "react";
import { PIPELINE_STATUS_LABEL } from "@/lib/ops-metrics";
import { TIME_ZONE } from "@/lib/org";
import { longestStage, type TaskDetail } from "@/lib/task-detail";
import type { TaskStatus } from "@/lib/tasks";
import { formatWorkHours } from "@/lib/work-clock";
import { cx } from "./ui";

// Sections of the task panel and task page, after the UI handoff's side panel (Tasks.html).

const STAGE_SHADE: Record<TaskStatus, string> = {
  PIPELINE: "bg-[#DDD5C5]",
  IN_PROGRESS: "bg-[#8C8576]",
  PENDING_APPROVAL: "bg-[#C9C2B4]",
  CLIENT_REVIEW: "bg-[#B0705A]",
  REJECTED: "bg-ink",
  ON_HOLD: "bg-bad",
  COMPLETED: "bg-good",
  DECLINED: "bg-sunken",
  CANCELLED: "bg-sunken",
};

export const when = (d: Date) => d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: TIME_ZONE });
const hours = (h: number | null) => formatWorkHours(h);

export function PanelSection({ title, aside, children, tint }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; tint?: boolean }) {
  return (
    <section className={cx("border-t border-line-soft px-5 py-5", tint && "bg-sunken/70")}>
      {(title || aside) && (
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          {title && <h3 className="text-[15px] font-semibold text-ink">{title}</h3>}
          {aside && <span className="text-[13px] text-muted">{aside}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Time in each stage: one bar split by stage, then the figures. */
export function StageBar({ stages }: { stages: TaskDetail["stages"] }) {
  const total = stages.reduce((s, x) => s + x.hours, 0);
  if (!stages.length || total <= 0) return <p className="text-sm text-muted">The stage clock starts when the task is assigned.</p>;
  return (
    <>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
        {stages.map((s) => (
          <span key={s.status} title={`${PIPELINE_STATUS_LABEL[s.status]} ${formatWorkHours(s.hours)}`} className={cx("h-full first:rounded-l-full last:rounded-r-full", STAGE_SHADE[s.status])} style={{ width: `${Math.max(2, (s.hours / total) * 100)}%` }} />
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
        {stages.map((s) => (
          <span key={s.status}>
            {PIPELINE_STATUS_LABEL[s.status]} {formatWorkHours(s.hours)}
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">Working hours only. In Progress and Revisions run on the assignee&apos;s clock, Under Review on the reviewer&apos;s; client time and blocked time count for nobody.</p>
    </>
  );
}

export function stageAside(stages: TaskDetail["stages"]) {
  return longestStage(stages, (s) => PIPELINE_STATUS_LABEL[s]);
}

const OUTCOME: Record<string, { label: string; tone: string }> = {
  APPROVED: { label: "Approved", tone: "text-good" },
  CHANGES: { label: "Changes", tone: "text-bad" },
  INCOMPLETE: { label: "Incomplete", tone: "text-warn" },
  CLIENT_REVIEW: { label: "With client", tone: "text-warn" },
};

/** Review rounds: what was sent, the answer, and how long the reviewer took. */
export function ReviewRounds({ rounds, now }: { rounds: TaskDetail["rounds"]; now: Date }) {
  if (!rounds.length) return <p className="text-sm text-muted">Nothing submitted yet. Each submission for review is a round.</p>;
  return (
    <ol className="space-y-4">
      {[...rounds].reverse().map((r) => {
        void now;
        const o = r.outcome ? OUTCOME[r.outcome] : null;
        return (
          <li key={r.id} className="flex gap-3 text-sm">
            <span className="w-6 shrink-0 text-muted">#{r.round}</span>
            <div className="min-w-0 flex-1">
              <div className="text-ink">
                {r.feedback ? (
                  <>
                    <span className="font-medium">{r.decidedBy?.name ?? "Reviewer"}:</span> {r.feedback}
                  </>
                ) : r.note ? (
                  <>
                    <span className="font-medium">{r.submittedBy.name}:</span> {r.note}
                  </>
                ) : (
                  <>Submitted by {r.submittedBy.name}</>
                )}
              </div>
              <div className="mt-0.5 text-xs text-muted">
                Sent {when(r.submittedAt)}
                {r.decidedAt ? ` · reply ${when(r.decidedAt)}` : " · waiting for review"}
                {r.link && (
                  <>
                    {" · "}
                    <a href={r.link} target="_blank" rel="noopener noreferrer" className="text-ink underline underline-offset-2">
                      Preview
                    </a>
                  </>
                )}
              </div>
            </div>
            <div className="shrink-0 text-right text-xs">
              <div className={cx("font-semibold", o?.tone ?? "text-muted")}>{o?.label ?? "Waiting"}</div>
              <div className="text-muted">{formatWorkHours(r.waitHours)} wait</div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** UI handoff (Tasks.html, task panel): one strip, "With <assignee> (counts for them) · With reviewer · First pass",
 * in working hours. */
export function DeliveryTrio({ kpis, assignee }: { kpis: TaskDetail["kpis"]; assignee?: string }) {
  const item = (value: ReactNode, label: string) => (
    <div className="flex flex-col">
      <span className="text-lg font-semibold text-ink">{value}</span>
      <span className="text-xs text-muted">{label}</span>
    </div>
  );
  return (
    <div className="grid grid-cols-3 gap-2.5">
      {item(hours(kpis.assigneeHours), assignee ? `With ${assignee.split(" ")[0]} (counts for them)` : "With assignee")}
      {item(hours(kpis.reviewerHours), "With reviewer")}
      {item(kpis.firstPass == null ? "—" : kpis.firstPass ? "Yes" : "No", "First pass")}
    </div>
  );
}

/** Status changes and comments, newest first. */
/** A comment with its @mentions highlighted (only names of real people count). */
function CommentText({ text, people }: { text: string; people: string[] }) {
  const names = [...people].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!names.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(@(?:${names.join("|")}))`, "g"));
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <span key={i} className="rounded bg-warn-tint px-0.5 font-medium text-warn">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
}

export function ActivityFeed({ items, people = [] }: { items: TaskDetail["activity"]; people?: string[] }) {
  if (!items.length) return <p className="mb-3 text-sm text-muted">No activity yet.</p>;
  return (
    <ol className="mb-4 space-y-2.5 text-sm">
      {items.map((a) => (
        <li key={a.id} className={cx(a.kind === "comment" && "rounded-[10px] bg-sunken/70 px-3 py-2")}>
          <span className="font-medium text-ink">{a.who}</span> <span className={a.kind === "comment" ? "text-ink whitespace-pre-line" : "text-muted"}>{a.kind === "comment" ? "" : a.text}</span>
          {a.kind === "comment" && (
            <div className="mt-0.5 whitespace-pre-line text-ink">
              <CommentText text={a.text} people={people} />
            </div>
          )}
          {a.note && <div className="text-[13px] whitespace-pre-line text-ink">{a.note}</div>}
          <div className="text-xs text-muted">{when(a.at)}</div>
        </li>
      ))}
    </ol>
  );
}
