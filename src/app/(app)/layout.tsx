import { AttendanceBar } from "@/components/attendance-bar";
import { MobileTabBar, MobileTopBar } from "@/components/mobile-nav";
import { closeForgottenSessions, todayFor } from "@/lib/attendance-data";
import { loadWorkCalendar } from "@/lib/work-calendar";
import { Sidebar } from "@/components/sidebar";
import { can, requireUser } from "@/lib/auth";
import { reportsToApprove } from "@/lib/client-report-data";
import { db } from "@/lib/db";
import { settleDeadlines } from "@/lib/deadline-workflow";
import { pipelineOnly } from "@/lib/deploy";
import { unreadCount } from "@/lib/inbox";
import { NAV, PIPELINE_ONLY_NAV, visibleNav } from "@/lib/nav";
import { getOrgSettings } from "@/lib/org";
import { logout } from "../login/actions";

// The handoff's frame: black sidebar with the signed-in person at its foot, cream page, no top bar. On phones the
// sidebar gives way to a top bar (logo, notifications, profile) and the bottom bar (Home, Tasks, + New task, Clients, Me).
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const clients = can(user, "clients.manage");
  // Deadline questions and date requests left unanswered for a working day settle here, before anything is shown.
  await settleDeadlines().catch((err) => console.error("settleDeadlines failed", err));
  // Attendance: forgotten clock-outs close at the end of that working day, then today's state for the bar.
  const now = new Date();
  const cal = await loadWorkCalendar();
  await closeForgottenSessions(cal, now).catch((err) => console.error("closeForgottenSessions failed", err));
  const today = await todayFor(cal, user.id, now);
  const [org, openTasks, reports, unread] = await Promise.all([
    getOrgSettings(),
    // The Tasks count: my open work.
    db.task.count({ where: { assigneeId: user.id, status: { notIn: ["COMPLETED", "DECLINED", "CANCELLED"] } } }),
    clients ? reportsToApprove() : Promise.resolve(0),
    unreadCount(user),
  ]);
  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <Sidebar
        items={visibleNav(user.permissions, pipelineOnly() ? PIPELINE_ONLY_NAV : NAV)}
        orgName={org.name}
        counts={{ tasks: openTasks, reports }}
        user={{ name: user.name, detail: user.designation ?? user.roleName }}
        signOut={logout}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <MobileTopBar unread={unread} initial={user.name.charAt(0).toUpperCase()} />
        <main className="relative min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-5 pb-28 md:px-8 md:py-7 print:overflow-visible">
          <AttendanceBar today={today} now={now} />
          {children}
        </main>
      </div>
      <MobileTabBar clients={clients} />
    </div>
  );
}
