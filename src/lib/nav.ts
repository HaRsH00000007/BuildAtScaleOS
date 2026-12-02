// Sidebar of BuildAtScaleOS. Shared by the client sidebar and server pages, so it must not live in a
// "use client" file. Pages also enforce `perm` on the server.
export type NavIcon = "home" | "tasks" | "folder" | "chart" | "settings" | "dot";
export type NavItem = { label: string; href: string; perm?: string; section?: string; icon?: NavIcon; badge?: "tasks" | "reports" };

export const NAV: NavItem[] = [
  { label: "Home", href: "/home", perm: "ops.view", icon: "home" },
  { label: "Overview", href: "/ops/overview", perm: "ops.manage", section: "Ops Tracker", icon: "dot" },
  { label: "Portfolio", href: "/ops/portfolio", perm: "ops.manage", icon: "chart" },
  { label: "Projects", href: "/projects", icon: "folder" },
  { label: "Tasks", href: "/ops/pipeline", perm: "ops.view", icon: "tasks", badge: "tasks" },
  { label: "My Tasks", href: "/my-tasks", icon: "dot" },
  { label: "Daily Desk", href: "/ops/daily-desk", perm: "ops.view", icon: "dot" },
  { label: "Delivery Canvas", href: "/ops/delivery-canvas", perm: "ops.view", icon: "dot" },
  { label: "My performance", href: "/performance", perm: "ops.view", icon: "chart" },
  { label: "Client RPA", href: "/ops/client-rpa", perm: "ops.rpa", icon: "dot" },
  // Settings is open to everyone: Profile and notifications; admins also get the team, lists and roles.
  { label: "Settings", href: "/settings", icon: "settings" },
  { label: "People", href: "/people", perm: "people.manage", section: "Admin", icon: "dot" },
  { label: "Departments", href: "/departments", perm: "people.manage", icon: "dot" },
  { label: "Clients & Projects", href: "/clients", perm: "clients.manage", icon: "folder" },
];

// Sidebar of a pipeline-only deployment, as in the UI handoff: Home, Tasks, Clients & Projects, My performance, Settings. People and
// Departments now sit inside Settings (Team and roles, Lists); their pages still work.
export const PIPELINE_ONLY_NAV: NavItem[] = [
  { label: "Home", href: "/home", perm: "ops.view", icon: "home" },
  { label: "Tasks", href: "/ops/pipeline", perm: "ops.view", icon: "tasks", badge: "tasks" },
  // Everyone sees it: admins get clients and reports, others the projects they lead or are a member of.
  { label: "Clients & Projects", href: "/clients", perm: "ops.view", icon: "folder", badge: "reports" },
  { label: "My performance", href: "/performance", perm: "ops.view", icon: "chart" },
  { label: "Settings", href: "/settings", icon: "settings" },
];

/** Items the user may open. */
export function visibleNav(permissions: readonly string[], items: NavItem[] = NAV): NavItem[] {
  const visible = items.filter((i) => !i.perm || permissions.includes(i.perm));
  // Keep a section heading when its first item is hidden.
  return visible.map((i, n) => {
    const section = items.slice(0, items.indexOf(i) + 1).reverse().find((x) => x.section)?.section;
    const prev = visible[n - 1];
    const prevSection = prev ? items.slice(0, items.indexOf(prev) + 1).reverse().find((x) => x.section)?.section : undefined;
    return { ...i, section: section !== prevSection ? section : undefined };
  });
}
