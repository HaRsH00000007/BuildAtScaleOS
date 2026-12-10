import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

// The full task page duplicated the Tasks drawer and was removed (live test, Dec 2026). Old links, including
// /my-tasks/<id>/edit, open the task in the drawer; the drawer checks who may see it.
export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const task = await db.task.findUnique({ where: { id }, select: { code: true } });
  if (!task?.code) notFound();
  redirect(`/ops/pipeline?task=${encodeURIComponent(task.code)}&month=all&scope=all`);
}
