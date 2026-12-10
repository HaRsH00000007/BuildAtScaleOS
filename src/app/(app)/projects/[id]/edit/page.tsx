import { notFound, redirect } from "next/navigation";
import { LinkButton, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { canManageProject } from "@/lib/projects";
import { updateProject } from "../../actions";
import { ProjectForm } from "../../project-form";

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? "";

export default async function EditProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const project = await db.project.findUnique({
    where: { id },
    include: { otherClients: { select: { clientId: true } }, members: { orderBy: [{ role: "desc" }, { user: { name: "asc" } }], select: { userId: true, role: true } } },
  });
  if (!project) notFound();
  if (!(await canManageProject(user, id))) redirect("/forbidden");
  const [clients, people] = await Promise.all([
    // Archived clients are hidden, except the ones this project already has.
    db.client.findMany({ where: { OR: [{ archivedAt: null }, { projects: { some: { id } } }, { sharedProjects: { some: { projectId: id } } }] }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  // The lead is the first manager, as on the project page; the other managers stay managers.
  const leadId = project.members.find((m) => m.role === "MANAGER")?.userId ?? "";
  return (
    <>
      <PageHeader
        title="Edit project"
        subtitle={`${project.code ?? ""} ${project.name}`.trim()}
        actions={
          <LinkButton href={`/projects/${id}`} variant="secondary">
            Back to project
          </LinkButton>
        }
      />
      <ProjectForm
        action={updateProject.bind(null, id)}
        clients={clients}
        people={people}
        project={{
          ...project,
          startDate: day(project.startDate),
          endDate: day(project.endDate),
          value: String(Number(project.value)),
          otherClientIds: project.otherClients.map((c) => c.clientId),
          leadId,
          memberIds: project.members.filter((m) => m.userId !== leadId).map((m) => m.userId),
        }}
      />
    </>
  );
}
