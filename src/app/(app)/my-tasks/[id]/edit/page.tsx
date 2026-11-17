import { notFound, redirect } from "next/navigation";
import { LinkButton, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isTaskAssigner } from "@/lib/task-access";
import { taskFormOptions } from "@/lib/task-options";
import { updateTask } from "../../actions";
import { TaskForm } from "../../task-forms";

export default async function EditTaskPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const task = await db.task.findUnique({ where: { id } });
  if (!task) notFound();
  if (!(await isTaskAssigner(user, task))) redirect("/forbidden");
  const options = await taskFormOptions(user);
  return (
    <>
      <PageHeader
        title="Edit task"
        subtitle={`${task.code} · Changing the assignee moves the task back to Backlog.`}
        actions={
          <LinkButton href={`/my-tasks/${id}`} variant="secondary">
            Back to the task
          </LinkButton>
        }
      />
      <TaskForm
        action={updateTask.bind(null, id)}
        options={options}
        currentUserId={user.id}
        task={{
          title: task.title,
          description: task.description,
          projectId: task.projectId,
          assigneeId: task.assigneeId,
          reviewerId: task.reviewerId,
          taskTypeId: task.taskTypeId,
          deadline: task.deadline?.toISOString().slice(0, 10) ?? "",
          deadlineTime: task.deadlineTime,
          estimatedHours: task.estimatedHours?.toString() ?? "",
          priority: task.priority,
          assetFormat: task.assetFormat,
          notes: task.notes,
          hideFromClientReport: task.hideFromClientReport,
        }}
      />
    </>
  );
}
