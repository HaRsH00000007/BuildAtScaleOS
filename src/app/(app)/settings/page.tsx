import Link from "next/link";
import { InlineAction } from "@/components/forms";
import { Avatar, Badge, Card, cx, LinkButton, Modal, PageHeader } from "@/components/ui";
import { can, requireUser } from "@/lib/auth";
import { listBlockerTypes } from "@/lib/blocker-types";
import { db } from "@/lib/db";
import { getOrgSettings } from "@/lib/org";
import { PRIORITIES, PRIORITY_LABEL } from "@/lib/ops-metrics";
import { getPriorityLabels } from "@/lib/priority-labels";
import { PERMISSIONS } from "@/lib/permissions";
import { readParams, type SearchParams } from "@/lib/url";
import { daysLabel, fmtDay, rangeLabel } from "@/lib/leave";
import { dateDay } from "@/lib/ops-metrics";
import { todayUtc } from "@/lib/org";
import { loadWorkCalendar } from "@/lib/work-calendar";
import { formatClock, leaveDays, parseHm } from "@/lib/work-clock";
import { logout } from "../../login/actions";
import { addHoliday, removeCustomHours, removeHoliday, saveCustomHours, saveWorkingHours } from "../leave/actions";
import { CustomHoursForm, HolidayForm, WorkingHoursForm } from "./hours-forms";
import { addTaskType, deleteTaskType } from "../departments/actions";
import { AutoSubmitSelect } from "../ops/pipeline/pipeline-forms";
import {
  addAssetFormat,
  addBlockerReason,
  deleteAssetFormat,
  deleteBlockerReason,
  deleteDepartmentFromSettings,
  deleteRole,
  saveDepartment,
  saveOrgSettings,
  savePriorityLabels,
  saveProfile,
  saveRole,
  setPersonRole,
} from "./actions";
import { DepartmentForm, OrgSettingsForm, PriorityForm, ProfileForm, RoleForm } from "./settings-forms";

// Settings (UI handoff: Settings.html). Admins get Team and roles, Lists, Organisation and Roles; everyone gets
// Profile and notifications. People are still added by an admin with a work email and a first password.

const PERMISSION_LIST = Object.entries(PERMISSIONS).map(([key, label]) => ({ key, label }));
const LIST_ERRORS: Record<string, string> = { name: "Names need 2 to 60 characters.", duplicate: "That name is already in the list." };
const inputClass = "h-10 min-w-0 flex-1 rounded-[10px] border border-line bg-field px-3 text-sm outline-none focus:border-ink";
const addClass = "h-10 rounded-[10px] bg-ink px-4 text-sm font-medium text-on-dark";
const maskPhone = (p: string | null) => (p ? (p.replace(/\D/g, "").length > 4 ? `${p.slice(0, 3)} ••• ${p.replace(/\D/g, "").slice(-4)}` : p) : "—");

type TabKey = "team" | "departments" | "lists" | "hours" | "org" | "roles" | "profile";

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const params = await readParams(searchParams);
  const canPeople = can(user, "people.manage");
  const canSettings = can(user, "settings.manage");
  const tabs: { key: TabKey; label: string }[] = [
    ...(canPeople ? [{ key: "team" as const, label: "Team and roles" }, { key: "departments" as const, label: "Departments" }, { key: "lists" as const, label: "Lists" }] : []),
    ...(canSettings
      ? [{ key: "hours" as const, label: "Working hours and holidays" }, { key: "org" as const, label: "Organisation" }, { key: "roles" as const, label: "Roles and permissions" }]
      : []),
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
          {tab === "departments" && <DepartmentsTab deptParam={params.dept} />}
          {tab === "lists" && <ListsTab error={params.error} editPriorities={params.priorities === "edit"} />}
          {tab === "hours" && <HoursTab editId={params.custom} />}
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

async function ListsTab({ error, editPriorities }: { error?: string; editPriorities: boolean }) {
  const [departments, assetFormats, blockers, priorityLabel] = await Promise.all([
    db.department.findMany({ orderBy: { name: "asc" }, include: { taskTypes: { orderBy: { name: "asc" } } } }),
    db.assetFormat.findMany({ orderBy: { createdAt: "asc" } }),
    listBlockerTypes(),
    getPriorityLabels(),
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
      <Card
        title="Priorities"
        actions={
          !editPriorities && (
            <LinkButton href="/settings?tab=lists&priorities=edit" size="sm" variant="secondary">
              Manage priorities
            </LinkButton>
          )
        }
      >
        {editPriorities ? (
          <PriorityForm action={savePriorityLabels} levels={PRIORITIES.map((p) => ({ key: p, name: priorityLabel[p], defaultName: PRIORITY_LABEL[p] }))} cancelHref="/settings?tab=lists" />
        ) : (
          <ul className="flex flex-wrap gap-2">{PRIORITIES.map((p) => chip(priorityLabel[p]))}</ul>
        )}
      </Card>
      <Card
        title="Task types"
        actions={
          <Link href="/settings?tab=departments" className="text-[13px] text-ink underline underline-offset-2">
            Manage departments
          </Link>
        }
      >
        {departments.length === 0 ? (
          <p className="text-sm text-muted">
            Task types belong to a department.{" "}
            <Link href="/settings?tab=departments&dept=new" className="text-ink underline">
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

/** Settings › Departments (review feedback): a list like Harmony's, showing each department's managers, designations and
 * the people in it with their designations. Add / Edit opens Harmony's dialog with only Managers and Designations. */
async function DepartmentsTab({ deptParam }: { deptParam?: string }) {
  const [departments, people] = await Promise.all([
    db.department.findMany({
      orderBy: { name: "asc" },
      include: {
        managers: { orderBy: { user: { name: "asc" } }, select: { user: { select: { id: true, name: true } } } },
        members: { where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, designation: true } },
        _count: { select: { taskTypes: true } },
      },
    }),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true, designation: true } }),
  ]);
  const editing = deptParam && deptParam !== "new" ? departments.find((d) => d.id === deptParam) : undefined;
  const open = deptParam === "new" || !!editing;
  // Designations already in use (on people or other departments), offered as "Add existing".
  const used = [...people.map((p) => p.designation), ...departments.flatMap((d) => d.designations)].filter((d): d is string => !!d);
  const known = [...new Map(used.map((d) => [d.toLowerCase(), d])).values()].sort((a, b) => a.localeCompare(b));
  const tag = (text: string) => (
    <span key={text} className="inline-block rounded-[8px] border border-line bg-field px-2 py-0.5 text-xs text-ink">
      {text}
    </span>
  );
  return (
    <>
      <Card
        flush
        title="Departments"
        actions={
          <LinkButton href="/settings?tab=departments&dept=new" size="sm">
            + Add department
          </LinkButton>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="border-y border-line text-left text-[13px] text-muted">
              <tr>
                <th className="px-5 py-2.5 font-normal">Department</th>
                <th className="px-3 py-2.5 font-normal">Managers</th>
                <th className="px-3 py-2.5 font-normal">Designations</th>
                <th className="px-3 py-2.5 font-normal">People</th>
                <th className="px-5 py-2.5 font-normal" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft align-top">
              {departments.map((d) => (
                <tr key={d.id}>
                  <td className="px-5 py-3">
                    <div className="font-medium text-ink">{d.name}</div>
                    <div className="text-xs text-muted">
                      {d.members.length} {d.members.length === 1 ? "person" : "people"} · {d._count.taskTypes} task {d._count.taskTypes === 1 ? "type" : "types"}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    {d.managers.length === 0 ? (
                      <span className="text-muted">—</span>
                    ) : (
                      <ul className="space-y-1">
                        {d.managers.map((m) => (
                          <li key={m.user.id} className="flex items-center gap-2 text-ink">
                            <Avatar name={m.user.name} size="sm" /> {m.user.name}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="px-3 py-3">{d.designations.length === 0 ? <span className="text-muted">—</span> : <div className="flex max-w-[260px] flex-wrap gap-1">{d.designations.map(tag)}</div>}</td>
                  <td className="px-3 py-3">
                    {d.members.length === 0 ? (
                      <span className="text-muted">Nobody yet</span>
                    ) : (
                      <ul className="space-y-1">
                        {d.members.map((m) => (
                          <li key={m.id}>
                            <span className="text-ink">{m.name}</span>
                            {m.designation && <span className="text-xs text-muted"> · {m.designation}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <Link href={`/settings?tab=departments&dept=${d.id}`} scroll={false} className="text-[13px] text-ink underline underline-offset-2">
                        Edit
                      </Link>
                      <InlineAction action={deleteDepartmentFromSettings} hidden={{ id: d.id }} variant="ghost" confirm={`Delete ${d.name}? Its people stay, without a department, and its task types are removed.`}>
                        Delete
                      </InlineAction>
                    </div>
                  </td>
                </tr>
              ))}
              {departments.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-center text-muted">
                    No departments yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line-soft px-5 py-3 text-[13px] text-muted">
          People join a department on Add person or Edit. Task types per department are under{" "}
          <Link href="/settings?tab=lists" className="text-ink underline underline-offset-2">
            Lists
          </Link>
          .
        </p>
      </Card>
      {open && (
        <Modal title={editing ? "Edit department" : "Add department"} closeHref="/settings?tab=departments">
          <DepartmentForm
            key={editing?.id ?? "new"}
            action={saveDepartment.bind(null, editing?.id ?? null)}
            people={people.map((p) => ({ id: p.id, name: p.name }))}
            knownDesignations={known}
            department={editing ? { name: editing.name, managerIds: editing.managers.map((m) => m.user.id), designations: editing.designations } : undefined}
            cancelHref="/settings?tab=departments"
          />
        </Modal>
      )}
    </>
  );
}

/** Settings › Working hours and holidays (UI handoff, Dec 2026): the hours task time counts in, holidays, a summary of
 * leave with the way into Leave and hours, and custom hours. */
async function HoursTab({ editId }: { editId?: string }) {
  const today = dateDay(todayUtc());
  const [org, holidays, custom, people, leave, cal, waiting] = await Promise.all([
    getOrgSettings(),
    db.holiday.findMany({ orderBy: { date: "asc" } }),
    db.customHours.findMany({
      where: { OR: [{ untilDate: null }, { untilDate: { gte: new Date(`${today}T00:00:00Z`) } }] },
      orderBy: [{ user: { name: "asc" } }, { fromDate: "asc" }],
      include: { user: { select: { name: true } } },
    }),
    db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.leaveRequest.findMany({
      where: { kind: "TIME_OFF", OR: [{ status: "PENDING" }, { status: "APPROVED", toDate: { gte: new Date(`${today}T00:00:00Z`) } }] },
      orderBy: { fromDate: "asc" },
      take: 8,
      include: { user: { select: { name: true } } },
    }),
    loadWorkCalendar(),
    db.leaveRequest.count({ where: { status: "PENDING" } }),
  ]);
  const editing = editId ? custom.find((c) => c.id === editId) : undefined;
  const dur = (s: string, e: string) => `${(parseHm(e) - parseHm(s)) / 60} h`;
  return (
    <div className="space-y-4">
      <Card title="Working hours and holidays">
        <p className="mb-4 text-[13px] text-muted">
          Task time is counted only inside these hours, for whoever holds the task: the assignee while it&apos;s in progress or in revisions, the reviewer while it&apos;s under review. Client time and blocked time count for nobody.
          Work done outside hours still counts as done.
        </p>
        <WorkingHoursForm action={saveWorkingHours} dayStart={org.dayStart} dayEnd={org.dayEnd} workDays={org.workDays} />
      </Card>
      <Card title="Holidays">
        <p className="mb-3 text-[13px] text-muted">Holidays are entered by hand. Add or remove as many as you need. The clock pauses for everyone on these days. Saturdays stay working days unless a holiday here falls on one.</p>
        {holidays.length ? (
          <ul className="mb-4 divide-y divide-line-soft rounded-xl border border-line-soft text-sm">
            {holidays.map((h) => (
              <li key={h.id} className="flex items-center gap-3 px-3.5 py-2">
                <span className="w-36 shrink-0 text-muted">
                  {fmtDay(dateDay(h.date))} {dateDay(h.date).slice(0, 4)}
                </span>
                <span className="flex-1 text-ink">{h.name}</span>
                <InlineAction action={removeHoliday} hidden={{ id: h.id }} variant="ghost" confirm={`Remove ${h.name}?`}>
                  Remove
                </InlineAction>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-sm text-muted">No holidays yet. Add your first one below.</p>
        )}
        <HolidayForm action={addHoliday} />
      </Card>
      <Card
        title="Leave"
        actions={
          <Link href="/settings/leave" className="text-[13px] text-ink underline underline-offset-2">
            Requests and archive{waiting ? ` (${waiting} waiting)` : ""}
          </Link>
        }
      >
        <p className="mb-3 text-[13px] text-muted">
          Admins only. Members never see anyone&apos;s leave history or totals; Home shows only who is off today. People apply from their profile or Home. A person&apos;s clock pauses only after an admin approves, and their tasks are
          handed over or moved as planned.
        </p>
        {leave.length ? (
          <ul className="divide-y divide-line-soft text-sm">
            {leave.map((l) => {
              const span = { from: dateDay(l.fromDate), to: dateDay(l.toDate ?? l.fromDate), half: l.half };
              return (
                <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="w-28 font-medium text-ink">{l.user.name}</span>
                  <span className="flex-1 text-ink">
                    {rangeLabel(span)} · {daysLabel(leaveDays(cal, span))}
                  </span>
                  <span className={cx("text-xs font-medium", l.status === "PENDING" ? "text-warn" : "text-good")}>{l.status === "PENDING" ? "Waiting for approval" : span.from > today ? "Approved" : "On leave"}</span>
                  {l.status === "PENDING" && (
                    <Link href="/settings/leave" className="text-[13px] text-ink underline underline-offset-2">
                      Review
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted">No upcoming leave.</p>
        )}
      </Card>
      <Card title="Custom hours">
        <p className="mb-3 text-[13px] text-muted">
          For anyone who works a different shift from the hours above. Only admins add, change or remove these, and no approval is needed. That person&apos;s clock counts only inside their own hours. People can also request
          different hours from their profile; approving a request adds it here. Removing someone&apos;s hours puts them back on {formatClock(parseHm(org.dayStart))} to {formatClock(parseHm(org.dayEnd))} from today.
        </p>
        {custom.length ? (
          <ul className="mb-4 divide-y divide-line-soft rounded-xl border border-line-soft text-sm">
            {custom.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2">
                <span className="w-28 font-medium text-ink">{c.user.name}</span>
                <span className="flex-1 text-ink">
                  {formatClock(parseHm(c.startTime))} to {formatClock(parseHm(c.endTime))} ({dur(c.startTime, c.endTime)}) ·{" "}
                  {c.untilDate ? `${fmtDay(dateDay(c.fromDate))} to ${fmtDay(dateDay(c.untilDate))}, then back to standard` : `from ${fmtDay(dateDay(c.fromDate))}, ongoing`}
                </span>
                <Link href={`/settings?tab=hours&custom=${c.id}`} scroll={false} className="px-2 text-[13px] text-ink underline underline-offset-2">
                  Edit
                </Link>
                <InlineAction action={removeCustomHours} hidden={{ id: c.id }} variant="ghost" confirm={`Remove ${c.user.name}'s custom hours? They go back to the standard hours from today.`}>
                  Remove
                </InlineAction>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-sm text-muted">Everyone works the standard hours.</p>
        )}
        <CustomHoursForm
          key={editing?.id ?? "new"}
          action={saveCustomHours.bind(null, editing?.id ?? null)}
          people={people}
          value={editing ? { userId: editing.userId, start: editing.startTime, end: editing.endTime, from: dateDay(editing.fromDate), until: editing.untilDate ? dateDay(editing.untilDate) : "" } : undefined}
          cancelHref={editing ? "/settings?tab=hours" : undefined}
        />
        <p className="mt-3 text-xs text-muted">Changes recalculate the live month. Locked monthly snapshots never change.</p>
      </Card>
    </div>
  );
}

async function OrgTab() {
  const org = await getOrgSettings();
  return (
    <Card title="Organisation and tasks">
      <OrgSettingsForm action={saveOrgSettings} org={{ name: org.name, taskApprovalRequired: org.taskApprovalRequired }} />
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
  const me = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true, designation: true, phone: true, morningSummary: true, notifyMe: true, calendarSync: true, role: { select: { name: true, description: true, permissions: true } } } });
  return (
    <Card title="Profile and notifications">
      <p className="mb-3 text-sm text-muted">
        {me.name} · {me.email}
        {me.designation && ` · ${me.designation}`}
      </p>
      <div className="mb-5 rounded-[10px] bg-sunken px-3.5 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted">Your role (access level)</span>
          <Badge>{me.role.name}</Badge>
        </div>
        {me.role.description && <p className="mt-1 text-xs text-muted">{me.role.description}</p>}
        {me.role.permissions.length > 0 && (
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-ink">
            {me.role.permissions
              .filter((p): p is keyof typeof PERMISSIONS => p in PERMISSIONS)
              .map((p) => (
                <li key={p}>{PERMISSIONS[p]}</li>
              ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">Only an admin can change your role.</p>
      </div>
      <div className="mb-5">
        <LinkButton href="/leave" variant="secondary" size="sm">
          Time off or different hours
        </LinkButton>
      </div>
      <ProfileForm action={saveProfile} profile={me} />
      <form action={logout} className="mt-6 border-t border-line-soft pt-4">
        <button className="text-sm font-medium text-bad">Sign out</button>
      </form>
    </Card>
  );
}
