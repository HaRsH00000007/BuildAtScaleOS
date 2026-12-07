import Link from "next/link";
import { notFound } from "next/navigation";
import { InlineAction } from "@/components/forms";
import { ActivityFeed, DeliveryTrio, ReviewRounds, StageBar, stageAside } from "@/components/task-sections";
import { Badge, Card, LinkButton, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatDate, formatHours } from "@/lib/format";
import { TASK_STATUS_LABEL } from "@/lib/labels";
import { dueText, formatTimeSlot } from "@/lib/ops-metrics";
import { getPriorityLabels } from "@/lib/priority-labels";
import { TIME_ZONE } from "@/lib/org";
import { canViewProject } from "@/lib/projects";
import { loadTaskDetail } from "@/lib/task-detail";
import { taskRights } from "@/lib/task-workflow";
import { ACTION_LABEL, allowedActions, canDeleteTask, canEditTask, canReassignTask, LOGGABLE } from "@/lib/tasks";
import { RunningTimer } from "@/components/timer";
import { addComment, decideReview, submitForReview } from "../../ops/pipeline/actions";
import { CommentForm, ReviewDecisionForm, SubmitRoundForm } from "../../ops/pipeline/pipeline-forms";
import { deleteTask, deleteTimeEntry, transitionTask } from "../actions";
import { LogTimeForm } from "../task-forms";

// The full task page: the side panel's review flow (rounds, stage time, activity and comments) plus the timer and
// time log, in the UI handoff's look.

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const task = await db.task.findUnique({
    where: { id },
    include: {
      project: { select: { id: true, name: true, client: { select: { name: true } } } },
      assignee: { select: { name: true } },
      assignedBy: { select: { name: true } },
      reviewer: { select: { name: true } },
      blockerType: { select: { name: true } },
      taskType: { include: { department: { select: { name: true } } } },
      timeEntries: { orderBy: { date: "desc" }, include: { user: { select: { name: true } } } },
    },
  });
  if (!task) notFound();
  const ctx = await taskRights(user, task);
  if (!ctx.isAssignee && !ctx.isReviewer && !(await canViewProject(user, task.projectId))) notFound();
  const now = new Date();
  const detail = await loadTaskDetail(task, now);
  const actions = allowedActions(task.status, ctx);
  // Submitting and reviewing have their own forms below; the header keeps the other moves.
  const buttons = actions.filter((a) => !["complete", "approve", "reject", "client_review"].includes(a));
  const total = task.timeEntries.reduce((s, e) => s + Number(e.hours), 0);
  const due = dueText({ ...task, blockerName: task.blockerType?.name }, now, TIME_ZONE);
  const lastRound = detail.rounds.at(-1);

  return (
    <>
      <PageHeader
        crumbs={
          <>
            <Link href="/ops/pipeline" className="underline underline-offset-2">
              Tasks
            </Link>{" "}
            › {task.code}
          </>
        }
        title={task.title}
        subtitle={`${task.project.client.name} · ${task.project.name}`}
        actions={
          <>
            {buttons.map((a) => (
              <InlineAction key={a} action={transitionTask} hidden={{ id: task.id, action: a }} variant={a === "start" || a === "resume" ? "primary" : "secondary"}>
                {ACTION_LABEL[a]}
              </InlineAction>
            ))}
            {(canEditTask(task.status, ctx) || canReassignTask(task.status, ctx)) && (
              <LinkButton href={`/my-tasks/${task.id}/edit`} variant="secondary" size="sm">
                {canEditTask(task.status, ctx) ? "Edit" : "Reassign"}
              </LinkButton>
            )}
            {canDeleteTask(task.status, ctx) && (
              <InlineAction action={deleteTask} hidden={{ id: task.id }} variant="danger" confirm="Delete this task and its time entries?">
                Delete
              </InlineAction>
            )}
            <LinkButton href={`/ops/pipeline?task=${task.code}`} variant="secondary" size="sm">
              Open in Tasks
            </LinkButton>
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          {actions.includes("approve") ? (
            <Card className="bg-sunken/70">
              <ReviewDecisionForm action={decideReview.bind(null, task.id)} round={lastRound?.round ?? 1} link={lastRound?.link ?? task.previewLink} clientStage={task.status === "CLIENT_REVIEW"} />
            </Card>
          ) : actions.includes("complete") ? (
            <Card className="bg-sunken/70">
              {lastRound?.outcome === "CHANGES" && lastRound.feedback && (
                <p className="mb-3 rounded-[10px] bg-surface px-3 py-2 text-sm">
                  <span className="font-medium">Changes asked:</span> {lastRound.feedback}
                </p>
              )}
              <SubmitRoundForm action={submitForReview.bind(null, task.id)} round={detail.rounds.length + 1} link={task.previewLink} />
            </Card>
          ) : null}

          <Card title="Time in each stage" actions={<span className="text-[13px] text-muted">{stageAside(detail.stages)}</span>}>
            <StageBar stages={detail.stages} />
          </Card>

          <Card title={`Review rounds · ${task.revisionCount} ${task.revisionCount === 1 ? "revision" : "revisions"}`}>
            <ReviewRounds rounds={detail.rounds} now={now} />
            <div className="mt-5 border-t border-line-soft pt-4">
              <DeliveryTrio kpis={detail.kpis} assignee={task.assignee?.name} />
            </div>
          </Card>

          <Card title={`Time log · ${formatHours(total)}`}>
            {task.status === "IN_PROGRESS" && task.startedAt && (
              <div className="mb-4 max-w-xs">
                <RunningTimer startedAt={task.startedAt.toISOString()} />
              </div>
            )}
            {ctx.isAssignee && LOGGABLE.includes(task.status) && (
              <div className="mb-4">
                <LogTimeForm taskId={task.id} today={new Date().toISOString().slice(0, 10)} />
              </div>
            )}
            {ctx.isAssignee && !LOGGABLE.includes(task.status) && <p className="mb-3 text-sm text-muted">Time can be logged once the task is started, until it is done.</p>}
            {task.timeEntries.length === 0 ? (
              <p className="text-sm text-muted">No time logged.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-[13px] text-muted">
                  <tr>
                    <th className="py-2 font-normal">Date</th>
                    <th className="font-normal">Hours</th>
                    <th className="font-normal">By</th>
                    <th className="font-normal">Note</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {task.timeEntries.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2">{formatDate(e.date)}</td>
                      <td>{formatHours(Number(e.hours))}</td>
                      <td>{e.user.name}</td>
                      <td className="text-muted">{e.note}</td>
                      <td className="text-right">
                        {e.userId === user.id && (
                          <InlineAction action={deleteTimeEntry} hidden={{ id: e.id }} variant="ghost" confirm="Delete this time entry?">
                            Delete
                          </InlineAction>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card title="Activity">
            <ActivityFeed items={detail.activity} />
            <CommentForm action={addComment.bind(null, task.id)} />
          </Card>
        </div>

        <Card title="Details" className="h-fit">
          <dl className="space-y-2.5 text-sm">
            <Row label="Status" value={<Badge tone={task.status === "COMPLETED" ? "green" : task.status === "ON_HOLD" ? "red" : "slate"}>{TASK_STATUS_LABEL[task.status]}</Badge>} />
            <Row label="Due" value={<span className="font-medium">{due.label}</span>} />
            <Row label="Priority" value={(await getPriorityLabels())[task.priority]} />
            <Row label="Project" value={<Link className="underline underline-offset-2" href={`/projects/${task.project.id}`}>{task.project.name}</Link>} />
            <Row label="Assignee" value={task.assignee.name} />
            <Row label="Reviewer" value={task.reviewer?.name ?? "—"} />
            <Row label="Assigned by" value={task.assignedBy.name} />
            <Row label="Task type" value={task.taskType ? `${task.taskType.department.name} · ${task.taskType.name}` : "General"} />
            <Row label="Asset format" value={task.assetFormat ?? "—"} />
            <Row label="Assigned date" value={formatDate(task.assignedDate)} />
            <Row label="Deadline" value={`${formatDate(task.deadline)}${task.deadlineTime ? ` · ${formatTimeSlot(task.deadlineTime)}` : ""}`} />
            <Row label="Completed date" value={formatDate(task.completedDate)} />
            <Row label="Estimate" value={task.estimatedHours ? formatHours(Number(task.estimatedHours)) : "—"} />
            <Row label="Client report" value={task.hideFromClientReport ? "Hidden" : "Included"} />
          </dl>
          {task.description && <p className="mt-4 border-t border-line-soft pt-3 text-sm whitespace-pre-wrap text-ink">{task.description}</p>}
          {task.notes && <p className="mt-3 text-sm whitespace-pre-wrap text-muted">{task.notes}</p>}
        </Card>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right text-ink">{value}</dd>
    </div>
  );
}
