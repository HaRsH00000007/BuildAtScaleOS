"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { assertPermission, AuthorizationError, can } from "@/lib/auth";
import { db } from "@/lib/db";
import { formObject, fromZod, toActionError, type ActionState } from "@/lib/actions";

// Clients & Projects (UI handoff: Clients.html, NewClient.html, NewProject.html). Clients carry a short code, an
// account lead, the contacts who get the weekly report and how it goes out. Projects can belong to several clients.

const flag = z
  .string()
  .optional()
  .transform((v) => v === "on" || v === "true");

const clientSchema = z.object({
  name: z.string({ required_error: "Name is required" }).min(2, "At least 2 characters").max(120),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,6}$/, "2 to 6 letters or digits, e.g. BIO")
    .optional(),
  accountLeadId: z.string().optional(),
  reportByEmail: flag,
  reportByWhatsapp: flag,
  reportsPaused: flag,
  notes: z.string().max(2000).optional(),
});

const contactSchema = z.object({
  name: z.string().min(2, "Each contact needs a name").max(120),
  role: z.string().max(120).optional(),
  email: z.string().email("Enter a valid email for each contact").optional(),
  whatsapp: z.string().max(30).optional(),
});

/** The contact rows of the form (name, role, email, WhatsApp per row); empty rows are skipped. */
function readContacts(formData: FormData) {
  const col = (k: string) => formData.getAll(k).map((v) => String(v).trim());
  const names = col("contactName");
  const roles = col("contactRole");
  const emails = col("contactEmail");
  const phones = col("contactWhatsapp");
  return names
    .map((name, i) => ({ name, role: roles[i] || undefined, email: emails[i] || undefined, whatsapp: phones[i] || undefined }))
    .filter((c) => c.name || c.role || c.email || c.whatsapp);
}

function refresh() {
  revalidatePath("/clients");
  revalidatePath("/projects", "layout");
  revalidatePath("/ops/pipeline");
}

/** Create (no id) or update a client with its contacts. */
export async function saveClient(id: string | null, _: ActionState, formData: FormData): Promise<ActionState> {
  let savedId: string;
  try {
    await assertPermission("clients.manage");
    const parsed = clientSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const contacts = readContacts(formData);
    for (const c of contacts) {
      const ok = contactSchema.safeParse(c);
      if (!ok.success) return { error: ok.error.issues[0]!.message, fieldErrors: { contacts: [ok.error.issues[0]!.message] } };
    }
    if (parsed.data.accountLeadId && !(await db.user.findFirst({ where: { id: parsed.data.accountLeadId, status: "ACTIVE" } }))) {
      return { error: "Please fix the highlighted fields.", fieldErrors: { accountLeadId: ["Choose an active team member"] } };
    }
    const data = {
      name: parsed.data.name,
      code: parsed.data.code ?? null,
      accountLeadId: parsed.data.accountLeadId ?? null,
      reportByEmail: parsed.data.reportByEmail,
      reportByWhatsapp: parsed.data.reportByWhatsapp,
      reportsPaused: parsed.data.reportsPaused,
      notes: parsed.data.notes ?? null,
    };
    savedId = await db.$transaction(async (tx) => {
      const client = id ? await tx.client.update({ where: { id }, data }) : await tx.client.create({ data });
      await tx.clientContact.deleteMany({ where: { clientId: client.id } });
      if (contacts.length) await tx.clientContact.createMany({ data: contacts.map((c) => ({ ...c, clientId: client.id })) });
      return client.id;
    });
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  redirect(`/clients?client=${savedId}`);
}

export async function deleteClient(formData: FormData) {
  await assertPermission("clients.manage");
  const id = String(formData.get("id"));
  // Projects keep their main client, so a client with projects cannot be deleted.
  if ((await db.project.count({ where: { clientId: id } })) > 0) redirect(`/clients?client=${id}&error=has-projects`);
  await db.client.delete({ where: { id } });
  refresh();
  redirect("/clients");
}

const projectSchema = z
  .object({
    name: z.string({ required_error: "Project name is required" }).min(2, "At least 2 characters").max(120),
    leadId: z.string({ required_error: "Choose the lead" }).min(1, "Choose the lead"),
    startDate: z.coerce.date({ errorMap: () => ({ message: "Enter a start date" }) }),
    endDate: z.coerce.date().optional(),
    status: z.enum(["ACTIVE", "ON_HOLD", "COMPLETED"]).default("ACTIVE"),
    description: z.string().max(2000).optional(),
  })
  .refine((p) => !p.endDate || p.endDate >= p.startDate, { path: ["endDate"], message: "Due date must be on or after the start date" });

/** The quick New project form: one or more clients, the lead, dates, status and what it covers. The first client is the
 * project's main client. Value, billing and the team are set on the project page. */
export async function createQuickProject(_: ActionState, formData: FormData): Promise<ActionState> {
  let created: string;
  try {
    const user = await assertPermission("projects.manage");
    const parsed = projectSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const clientIds = [...new Set(formData.getAll("clientIds").map(String).filter(Boolean))];
    if (!clientIds.length) return { error: "Please fix the highlighted fields.", fieldErrors: { clientIds: ["Add at least one client"] } };
    if ((await db.client.count({ where: { id: { in: clientIds } } })) !== clientIds.length) throw new AuthorizationError("One of the clients no longer exists");
    const lead = await db.user.findFirst({ where: { id: parsed.data.leadId, status: "ACTIVE" }, select: { id: true } });
    if (!lead) return { error: "Please fix the highlighted fields.", fieldErrors: { leadId: ["Choose an active team member"] } };
    // The lead manages the project. The creator also stays a manager unless they can see every project anyway.
    const managers = new Set([lead.id, ...(can(user, "projects.view_all") ? [] : [user.id])]);
    // Members get access to the project and its tasks (review feedback: a lead alone was not enough).
    const memberIds = [...new Set(formData.getAll("memberIds").map(String).filter((m) => m && !managers.has(m)))];
    const members = (await db.user.findMany({ where: { id: { in: memberIds }, status: "ACTIVE" }, select: { id: true } })).map((u) => u.id);
    const [main, ...others] = clientIds;
    const project = await db.project.create({
      data: {
        name: parsed.data.name,
        clientId: main!,
        startDate: parsed.data.startDate,
        endDate: parsed.data.endDate ?? null,
        status: parsed.data.status,
        description: parsed.data.description ?? null,
        otherClients: { create: others.map((clientId) => ({ clientId })) },
        members: { create: [...[...managers].map((userId) => ({ userId, role: "MANAGER" as const })), ...members.map((userId) => ({ userId, role: "MEMBER" as const }))] },
      },
    });
    created = project.id;
  } catch (err) {
    return toActionError(err);
  }
  refresh();
  redirect(`/projects/${created}`);
}
