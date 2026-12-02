"use client";

import Link from "next/link";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { PeoplePicker } from "@/components/people-picker";
import { ActionForm, Field } from "@/components/forms";
import { buttonClass, cx } from "@/components/ui";
import type { ActionState } from "@/lib/actions";

// One popup in several modes (UI handoff: NewClient.html, NewProject.html, EditClient.html): a Client / Project switch
// when creating, the client form (name, short code, account lead, report contacts and channel) or the quick project
// form (name, one or more clients, lead, dates, status, description).

type Person = { id: string; name: string };
type Contact = { name: string; role: string | null; email: string | null; whatsapp: string | null };
export type ClientValues = {
  name: string;
  code: string | null;
  accountLeadId: string | null;
  reportByEmail: boolean;
  reportByWhatsapp: boolean;
  reportsPaused: boolean;
  notes: string | null;
  contacts: Contact[];
};

function Save({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={buttonClass("primary")}>
      {pending ? "Saving…" : label}
    </button>
  );
}

function Footer({ closeHref, label, note, extra }: { closeHref: string; label: string; note?: string; extra?: React.ReactNode }) {
  return (
    <div className="-mx-6 -mb-6 mt-6 border-t border-line px-6 py-5">
      {note && <p className="mb-3 text-xs text-muted">{note}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>{extra}</div>
        <div className="flex gap-2">
          <Link href={closeHref} scroll={false} className={buttonClass("secondary")}>
            Cancel
          </Link>
          <Save label={label} />
        </div>
      </div>
    </div>
  );
}

export function ClientProjectForm({
  startKind,
  kinds,
  people,
  clients,
  client,
  defaultClientId,
  currentUserId,
  saveClient,
  saveProject,
  closeHref,
}: {
  startKind: "client" | "project";
  kinds: ("client" | "project")[];
  people: Person[];
  clients: { id: string; name: string }[];
  client?: ClientValues;
  defaultClientId?: string;
  currentUserId: string;
  saveClient: (s: ActionState, f: FormData) => Promise<ActionState>;
  saveProject: (s: ActionState, f: FormData) => Promise<ActionState>;
  closeHref: string;
}) {
  const [kind, setKind] = useState(startKind);
  return (
    <>
      {kinds.length > 1 && (
        <div className="mb-5 inline-flex rounded-full bg-sunken p-1">
          {kinds.map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k} className={cx("h-9 rounded-full px-6 text-sm font-medium", kind === k ? "bg-ink text-on-dark" : "text-muted hover:text-ink")}>
              {k === "client" ? "Client" : "Project"}
            </button>
          ))}
        </div>
      )}
      {kind === "client" ? (
        <ClientFields action={saveClient} people={people} client={client} currentUserId={currentUserId} closeHref={closeHref} />
      ) : (
        <ProjectFields action={saveProject} people={people} clients={clients} defaultClientId={defaultClientId} currentUserId={currentUserId} closeHref={closeHref} />
      )}
    </>
  );
}

const blankContact = (): Contact => ({ name: "", role: null, email: null, whatsapp: null });

function ClientFields({ action, people, client, currentUserId, closeHref }: { action: (s: ActionState, f: FormData) => Promise<ActionState>; people: Person[]; client?: ClientValues; currentUserId: string; closeHref: string }) {
  const [contacts, setContacts] = useState<Contact[]>(client?.contacts.length ? client.contacts : [blankContact()]);
  return (
    <ActionForm action={action}>
      {(state) => {
        const err = state.fieldErrors ?? {};
        return (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
              <Field label="Client name" name="name" error={err.name} required>
                <input id="name" name="name" defaultValue={client?.name} className="input" required autoFocus placeholder="e.g. Bioarc" />
              </Field>
              <Field label="Short code" name="code" error={err.code}>
                <input id="code" name="code" defaultValue={client?.code ?? ""} className="input uppercase" maxLength={6} placeholder="BIO" />
              </Field>
            </div>
            <Field label="Account lead" name="accountLeadId" error={err.accountLeadId}>
              <select id="accountLeadId" name="accountLeadId" defaultValue={client ? (client.accountLeadId ?? "") : currentUserId} className="input">
                <option value="">Nobody yet</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <div>
              <span className="label">Contacts who get the weekly report</span>
              <div className="space-y-2">
                {contacts.map((c, i) => (
                  <div key={i} className="grid gap-2 rounded-xl border border-line bg-field/60 p-2.5 sm:grid-cols-2">
                    <input name="contactName" defaultValue={c.name} placeholder="Name" aria-label={`Contact ${i + 1} name`} className="input" />
                    <input name="contactRole" defaultValue={c.role ?? ""} placeholder="Role, e.g. Marketing head" aria-label={`Contact ${i + 1} role`} className="input" />
                    <input name="contactEmail" type="email" defaultValue={c.email ?? ""} placeholder="Email" aria-label={`Contact ${i + 1} email`} className="input" />
                    <div className="flex gap-2">
                      <input name="contactWhatsapp" defaultValue={c.whatsapp ?? ""} placeholder="WhatsApp" aria-label={`Contact ${i + 1} WhatsApp`} className="input" />
                      {contacts.length > 1 && (
                        <button type="button" onClick={() => setContacts(contacts.filter((_, n) => n !== i))} aria-label={`Remove contact ${i + 1}`} className="shrink-0 rounded-[10px] border border-line px-3 text-muted hover:border-ink hover:text-ink">
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {err.contacts?.[0] && <p className="mt-1 text-xs text-bad">{err.contacts[0]}</p>}
              <button type="button" onClick={() => setContacts([...contacts, blankContact()])} className="mt-2 rounded-full border border-dashed border-subtle px-3 py-1.5 text-[13px] text-ink hover:border-ink">
                + Add contact
              </button>
            </div>
            <fieldset>
              <legend className="label">Weekly report goes by</legend>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="reportByEmail" defaultChecked={client ? client.reportByEmail : true} className="size-4 accent-ink" /> Email
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="reportByWhatsapp" defaultChecked={client?.reportByWhatsapp} className="size-4 accent-ink" /> WhatsApp
                </label>
                <label className="flex items-center gap-2 text-muted">
                  <input type="checkbox" name="reportsPaused" defaultChecked={client?.reportsPaused} className="size-4 accent-ink" /> Pause reports for this client
                </label>
              </div>
            </fieldset>
            <Field label="Notes" name="notes" error={err.notes}>
              <textarea id="notes" name="notes" rows={2} defaultValue={client?.notes ?? ""} className="input" />
            </Field>
            <Footer closeHref={closeHref} label={client ? "Save client" : "Create client"} note="Weekly reports are drafted Friday and sent Saturday 10:00 IST once approved. Report sending is switched on in a later phase." />
          </div>
        );
      }}
    </ActionForm>
  );
}

function ProjectFields({ action, people, clients, defaultClientId, currentUserId, closeHref }: { action: (s: ActionState, f: FormData) => Promise<ActionState>; people: Person[]; clients: { id: string; name: string }[]; defaultClientId?: string; currentUserId: string; closeHref: string }) {
  const [picked, setPicked] = useState<string[]>(defaultClientId && clients.some((c) => c.id === defaultClientId) ? [defaultClientId] : []);
  const name = (id: string) => clients.find((c) => c.id === id)?.name ?? "";
  const today = new Date().toISOString().slice(0, 10);
  const [leadId, setLeadId] = useState(currentUserId);
  return (
    <ActionForm action={action}>
      {(state) => {
        const err = state.fieldErrors ?? {};
        return (
          <div className="space-y-4">
            <Field label="Project name" name="name" error={err.name} required>
              <input id="name" name="name" className="input" required autoFocus placeholder="e.g. Bioarc Media Experience" />
            </Field>
            <div>
              <span className="label">Clients (one or more)</span>
              <div className="flex min-h-12 flex-wrap items-center gap-1.5 rounded-[10px] border border-line bg-field px-2.5 py-2">
                {picked.map((id) => (
                  <span key={id} className="inline-flex items-center gap-1 rounded-full bg-ink py-1 pr-1.5 pl-3 text-[13px] text-on-dark">
                    <input type="hidden" name="clientIds" value={id} />
                    {name(id)}
                    <button type="button" onClick={() => setPicked(picked.filter((x) => x !== id))} aria-label={`Remove ${name(id)}`} className="rounded-full px-1 text-on-dark-muted hover:text-on-dark">
                      ×
                    </button>
                  </span>
                ))}
                {clients
                  .filter((c) => !picked.includes(c.id))
                  .slice(0, 8)
                  .map((c) => (
                    <button key={c.id} type="button" onClick={() => setPicked([...picked, c.id])} className="rounded-full border border-dashed border-subtle px-3 py-1 text-[13px] text-ink hover:border-ink">
                      + {c.name}
                    </button>
                  ))}
                {clients.length > 8 && (
                  <select
                    aria-label="Add another client"
                    value=""
                    onChange={(e) => e.target.value && setPicked([...picked, e.target.value])}
                    className="h-8 rounded-full border border-dashed border-subtle bg-transparent px-2 text-[13px] text-ink"
                  >
                    <option value="">More…</option>
                    {clients
                      .filter((c) => !picked.includes(c.id))
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                )}
              </div>
              {err.clientIds?.[0] && <p className="mt-1 text-xs text-bad">{err.clientIds[0]}</p>}
              {picked.length > 1 && <p className="mt-1 text-xs text-muted">{name(picked[0]!)} is the main client; the project is shared with the others.</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Lead" name="leadId" error={err.leadId} required>
                <select id="leadId" name="leadId" value={leadId} onChange={(e) => setLeadId(e.target.value)} className="input">
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Start" name="startDate" error={err.startDate} required>
                <input id="startDate" name="startDate" type="date" defaultValue={today} className="input" required />
              </Field>
              <Field label="Due" name="endDate" error={err.endDate}>
                <input id="endDate" name="endDate" type="date" className="input" />
              </Field>
            </div>
            <div>
              <span className="label">Members (they can open the project and its tasks)</span>
              <PeoplePicker name="memberIds" people={people} exclude={[leadId]} label="Add a member" placeholder="+ Add a member" />
            </div>
            <Field label="Status" name="status" error={err.status}>
              <select id="status" name="status" defaultValue="ACTIVE" className="input">
                <option value="ACTIVE">Active</option>
                <option value="ON_HOLD">On hold</option>
                <option value="COMPLETED">Completed</option>
              </select>
            </Field>
            <Field label="What this project covers (optional)" name="description" error={err.description}>
              <textarea id="description" name="description" rows={3} className="input" />
            </Field>
            <Footer
              closeHref={closeHref}
              label="Create project"
              note="Project value and billing are set on the project page afterwards."
              extra={
                <Link href="/projects/new" className="text-[13px] text-muted underline underline-offset-2">
                  Full form (value, billing, team)
                </Link>
              }
            />
          </div>
        );
      }}
    </ActionForm>
  );
}
