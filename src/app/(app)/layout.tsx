import { Sidebar } from "@/components/sidebar";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { pipelineOnly } from "@/lib/deploy";
import { NAV, PIPELINE_ONLY_NAV, visibleNav } from "@/lib/nav";
import { getOrgSettings } from "@/lib/org";
import { logout } from "../login/actions";

// The handoff's frame: black sidebar with the signed-in person at its foot, cream page. No top bar.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [org, openTasks] = await Promise.all([
    getOrgSettings(),
    // The Tasks count: my open work.
    db.task.count({ where: { assigneeId: user.id, status: { notIn: ["COMPLETED", "DECLINED"] } } }),
  ]);
  return (
    <div className="flex h-screen">
      <Sidebar
        items={visibleNav(user.permissions, pipelineOnly() ? PIPELINE_ONLY_NAV : NAV)}
        orgName={org.name}
        counts={{ tasks: openTasks }}
        user={{ name: user.name, detail: user.designation ?? user.roleName }}
        signOut={logout}
      />
      <main className="min-w-0 flex-1 overflow-y-auto px-8 py-7">{children}</main>
    </div>
  );
}
