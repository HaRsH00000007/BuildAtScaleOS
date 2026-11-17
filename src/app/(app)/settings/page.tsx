import Link from "next/link";
import { InlineAction } from "@/components/forms";
import { Badge, Card, cx, LinkButton, PageHeader } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { listBlockerTypes } from "@/lib/blocker-types";
import { db } from "@/lib/db";
import { getOrgSettings } from "@/lib/org";
import { PRIORITIES, PRIORITY_LABEL } from "@/lib/ops-metrics";
import { PERMISSIONS } from "@/lib/permissions";
import { readParams, type SearchParams } from "@/lib/url";
import { logout } from "../../login/actions";
import { addTaskType, deleteTaskType } from "../departments/actions";
import { AutoSubmitSelect } from "../ops/pipeline/pipeline-forms";
import { addAssetFormat, addBlockerReason, deleteAssetFormat, deleteBlockerReason, deleteRole, saveOrgSettings, saveProfile, saveRole, setPersonRole } from "./actions";
import { OrgSettingsForm, ProfileForm, RoleForm } from "./settings-forms";

// Settings (UI handoff: Settings.html). Admins get Team and roles, Lists, Organisation and Roles; everyone gets
// Profile and notifications. People are still added by an admin with a work email and a first password.

const PERMISSION_LIST = Object.entries(PERMISSIONS).map(([key, label]) => ({ key, label }));
const LIST_ERRORS: Record<string, string> = { name: "Names need 2 to 60 characters.", duplicate: "That name is already in the list." };
const inputClass = "h-10 min-w-0 flex-1 rounded-[10px] border border-line bg-field px-3 text-sm outline-none focus:border-ink";
const addClass = "h-10 rounded-[10px] bg-ink px-4 text-sm font-medium text-on-dark";
const maskPhone = (p: string | null) => (p ? (p.replace(/\D/g, "").length > 4 ? `${p.slice(0, 3)} ••• ${p.replace(/\D/g, "").slice(-4)}` : p) : "—");

type TabKey = "team" | "lists" | "org" | "roles" | "profile";

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const canPeople = can(user, "people.manage");
  const canSettings = can(user, "settings.manage");
  const tabs: { key: TabKey; label: string }[] = [
    ...(canPeople ? [{ key: "team" as const, label: "Team and roles" }, { key: "lists" as const, label: "Lists" }] : []),
    ...(canSettings ? [{ key: "org" as const, label: "Organisation" }, { key: "roles" as const, label: "Roles and permissions" }] : []),
    { key: "profile", label: "Profile and notifications" },
  ];
  const tab: TabKey = tabs.find((t) => t.key === params.tab)?.key ?? tabs[0]!.key;
  const admin = canPeople || canSettings;

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageHeader title="Settings" subtitle={admin ? "Admin view. Team members see only Profile and notifications here." : "Your profile and how we reach you. Team, lists and roles are managed by admins."} />
      <div className="grid items-start gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
        <nav className="flex flex-col gap-1">
          {tabs.map((t) => (
            <Link key={t.key} href={`/settings?tab=${t.key}`} aria-current={tab === t.key ? "page" : undefined} className={cx("rounded-[10px] px-3.5 py-2.5 text-sm", tab === t.key ? "bg-ink font-medium text-on-dark" : "text-ink hover:bg-sunken")}>
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0">
          {tab === "team" && <TeamTab currentUserId={user.id} showExited={params.status === "exited"} />}
          {tab === "lists" && <ListsTab error={params.error} />}
          {tab === "org" && <OrgTab />}
          {tab === "roles" && <RolesTab roleParam={params.role} />}
          {tab === "profile" && <ProfileTab userId={user.id} />}
        </div>
      </div>
    </div>
  );
}

async function TeamTab({ currentUserId, showExited }: { currentUserId: string; showExited: boolean }) {
  const [people, roles] = await Promise.all([
    db.user.findMany({ where: { status: showExited ? "EXITED" : "ACTIVE" }, orderBy: { name: "asc" }, include: { role: { select: { id: true, name: true } }, department: { select: { name: true } } } }),
    db.role.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return (
    <Card
      flush
      title="Team and roles"
      actions={
        <LinkButton href="/people/new" size="sm">
          Add member
        </LinkButton>
      }
    >
      <p className="px-5 pb-4 text-[13px] text-muted">
        Add a member with their work email and a first password; they sign in with those. Access is their role. Only admins change settings and roles.{" "}
        <Link href={showExited ? "/settings?tab=team" : "/settings?tab=team&status=exited"} className="text-ink underline underline-offset-2">
          {showExited ? "Show active people" : "Show deactivated people"}
        </Link>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-y border-line text-left text-[13px] text-muted">
            <tr>
              <th className="px-5 py-2.5 font-normal">Name</th>
              <th className="px-3 py-2.5 font-normal">Role / specialty</th>
              <th className="px-3 py-2.5 font-normal">Access</th>
              <th className="px-3 py-2.5 font-normal">WhatsApp</th>
              <th className="px-5 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {people.map((p) => (
              <tr key={p.id}>
                <td className="px-5 py-3">
                  <div className="font-medium text-ink">{p.name}</div>
                  <div className="text-xs text-muted">{p.email}</div>
                </td>
                <td className="px-3 py-3 text-ink">
                  {p.designation ?? "—"}
                  {p.department && <div className="text-xs text-muted">{p.department.name}</div>}
                </td>
                <td className="px-3 py-3">
                  {p.id === currentUserId ? (
                    <Badge>{p.role.name} (you)</Badge>
                  ) : (
                    <AutoSubmitSelect action={setPersonRole} hidden={{ userId: p.id }} name="roleId" value={p.role.id} label={`Access for ${p.name}`} options={roles.map((r) => ({ value: r.id, label: r.name }))} />
                  )}
                </td>
                <td className="px-3 py-3 text-muted">{maskPhone(p.phone)}</td>
                <td className="px-5 py-3 text-right">
                  <Link href={`/people/${p.id}/edit`} className="text-[13px] text-ink underline underline-offset-2">
                    Edit
                  </Link>
                </td>
              </tr>
            ))}
            {people.length === 0 && (
              <tr>
                <td colSpan={5} className="px-5 py-6 text-center text-muted">
                  Nobody here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line-soft px-5 py-3 text-[13px] text-muted">Edit resets a password, changes details or deactivates someone (they are signed out everywhere).</p>
    </Card>
  );
}

async function ListsTab({ error }: { error?: string }) {
  const [departments, assetFormats, blockers] = await Promise.all([
    db.department.findMany({ orderBy: { name: "asc" }, include: { taskTypes: { orderBy: { name: "asc" } } } }),
    db.assetFormat.findMany({ orderBy: { createdAt: "asc" } }),
    listBlockerTypes(),
  ]);
  const chip = (name: string, remove?: React.ReactNode) => (
    <li key={name} className="flex items-center gap-1 rounded-full border border-line bg-field py-1 pr-1 pl-3 text-[13px] text-ink">
      {name}
      {remove}
    </li>
  );
  return (
    <div className="space-y-4">
      {error && LIST_ERRORS[error] && (
        <div role="alert" className="rounded-[10px] bg-bad-tint px-3 py-2 text-sm text-bad">
          {LIST_ERRORS[error]}
        </div>
      )}
      <Card title="Priorities">
        <ul className="flex flex-wrap gap-2">{PRIORITIES.map((p) => chip(PRIORITY_LABEL[p]))}</ul>
      </Card>
      <Card
        title="Task types"
        actions={
          <Link href="/departments" className="text-[13px] text-ink underline underline-offset-2">
            Manage departments
          </Link>
        }
      >
        {departments.length === 0 ? (
          <p className="text-sm text-muted">
            Task types belong to a department.{" "}
            <Link href="/departments" className="text-ink underline">
              Add a department
            </Link>{" "}
            first.
          </p>
        ) : (
          <div className="space-y-4">
            {departments.map((d) => (
              <div key={d.id}>
                <div className="mb-2 text-[13px] font-medium text-muted">{d.name}</div>
                <ul className="mb-2 flex flex-wrap gap-2">
                  {d.taskTypes.map((t) =>
                    chip(
                      t.name,
                      <InlineAction action={deleteTaskType} hidden={{ id: t.id }} variant="ghost" confirm={`Remove the task type ${t.name}?`}>
                        ×
                      </InlineAction>,
                    ),
                  )}
                  {d.taskTypes.length === 0 && <li className="text-sm text-muted">No task types yet.</li>}
                </ul>
                <form action={addTaskType} className="flex max-w-md gap-2">
                  <input type="hidden" name="departmentId" value={d.id} />
                  <input name="name" placeholder={`New ${d.name} task type`} className={inputClass} required aria-label={`New task type for ${d.name}`} />
                  <button className={addClass}>Add</button>
                </form>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Card title="Asset formats">
        <ul className="mb-3 flex flex-wrap gap-2">
          {assetFormats.map((a) =>
            chip(
              a.name,
              <InlineAction action={deleteAssetFormat} hidden={{ id: a.id }} variant="ghost" confirm={`Remove ${a.name}? Tasks keep the format they have.`}>
                ×
              </InlineAction>,
            ),
          )}
        </ul>
        <form action={addAssetFormat} className="flex max-w-md gap-2">
          <input name="name" placeholder="e.g. 4:5 Feed Post" className={inputClass} required aria-label="New asset format" />
          <button className={addClass}>Add</button>
        </form>
      </Card>
      <Card title="Blockers">
        <ul className="mb-3 flex flex-wrap gap-2">
          {blockers.map((b) =>
            chip(
              b.name,
              <InlineAction action={deleteBlockerReason} hidden={{ id: b.id }} variant="ghost" confirm={`Remove ${b.name}? Tasks blocked for this reason keep their note.`}>
                ×
              </InlineAction>,
            ),
          )}
        </ul>
        <form action={addBlockerReason} className="flex max-w-md gap-2">
          <input name="name" placeholder="e.g. Waiting on legal sign-off" className={inputClass} required aria-label="New blocker" />
          <button className={addClass}>Add</button>
        </form>
      </Card>
    </div>
  );
}

async function OrgTab() {
  const org = await getOrgSettings();
  return (
    <Card title="Organisation and tasks">
      <OrgSettingsForm action={saveOrgSettings} org={{ ...org, autoApproveMaxHours: org.autoApproveMaxHours.toString() }} />
    </Card>
  );
}

async function RolesTab({ roleParam }: { roleParam?: string }) {
  const roles = await db.role.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { users: true } } } });
  const editing = roleParam === "new" ? null : roles.find((r) => r.id === roleParam);
  return (
    <Card
      title="Roles and permissions"
      actions={
        <Link href="/settings?tab=roles&role=new" className="text-[13px] text-ink underline underline-offset-2">
          New role
        </Link>
      }
    >
      <ul className="mb-4 divide-y divide-line-soft text-sm">
        {roles.map((r) => (
          <li key={r.id} className={cx("flex flex-wrap items-center gap-2 py-2.5", editing?.id === r.id && "bg-selected")}>
            <Link href={`/settings?tab=roles&role=${r.id}`} className="font-medium text-ink hover:underline">
              {r.name}
            </Link>
            <span className="text-xs text-muted">{r.description}</span>
            <span className="ml-auto text-xs text-muted">
              {r._count.users} {r._count.users === 1 ? "person" : "people"} · {r.permissions.length} permissions
            </span>
            {r.isSystem ? (
              <Badge>Built-in</Badge>
            ) : (
              r._count.users === 0 && (
                <InlineAction action={deleteRole} hidden={{ id: r.id }} variant="ghost" confirm={`Delete the role ${r.name}?`}>
                  Delete
                </InlineAction>
              )
            )}
          </li>
        ))}
      </ul>
      {(editing || roleParam === "new") && (
        <div className="border-t border-line-soft pt-4">
          <h3 className="mb-3 text-sm font-semibold">{editing ? `Edit ${editing.name}` : "New role"}</h3>
          <RoleForm key={editing?.id ?? "new"} action={saveRole.bind(null, editing?.id ?? null)} role={editing ?? undefined} permissions={PERMISSION_LIST} />
        </div>
      )}
    </Card>
  );
}

async function ProfileTab({ userId }: { userId: string }) {
  const me = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true, designation: true, phone: true, morningSummary: true, notifyMe: true, calendarSync: true, role: { select: { name: true } } } });
  return (
    <Card title="Profile and notifications">
      <p className="mb-5 text-sm text-muted">
        {me.name} · {me.email} · {me.designation ?? me.role.name}
      </p>
      <ProfileForm action={saveProfile} profile={me} />
      <form action={logout} className="mt-6 border-t border-line-soft pt-4">
        <button className="text-sm font-medium text-bad">Sign out</button>
      </form>
    </Card>
  );
}
