// Deployment switches. PIPELINE_ONLY=true publishes the UI handoff's screens (Home, Tasks, My performance, sign-in) for
// employees and the admin pages that feed them; the rest of the app stays available locally and without the flag.

/** Where a pipeline-only deployment lands, and where pages it does not serve send people. */
export const PIPELINE_HOME = "/home";
const PIPELINE = "/ops/pipeline";

export const pipelineOnly = () => process.env.PIPELINE_ONLY === "true";

/**
 * Project profitability (Phase 2: project value, income and expenses, estimated profit, invoices). It is built on the
 * dev branch while the live task tracker runs from main, so it stays off in production until it ships:
 * FEATURE_PROFITABILITY=true or false sets it; unset, it is on locally and off on a pipeline-only deployment.
 */
export function profitabilityEnabled(): boolean {
  const v = process.env.FEATURE_PROFITABILITY;
  return v ? v === "true" : !pipelineOnly();
}

// The pipeline's "New task" button and the task panel's full-task link open these single-task pages.
const TASK_PAGE = /^\/my-tasks\/(new|(?!complete$|report$)[^/]+(\/edit)?)$/;

// A task needs a project and an assignee, so the pipeline can't run without these. Each page checks its own permission,
// so employees get no access from this list.
const ADMIN_PAGES = ["/projects", "/people", "/departments", "/clients", "/settings"];

/** Paths a pipeline-only deployment serves: Home, My performance, the pipeline (and its CSV export), creating/opening a
 * single task, Time off and hours, the admin pages, sign-in and the no-access page. */
export function isPipelineOnlyPath(pathname: string): boolean {
  const within = (page: string) => pathname === page || pathname.startsWith(`${page}/`);
  return within(PIPELINE_HOME) || within(PIPELINE) || within("/performance") || within("/inbox") || within("/leave") || within("/attendance") || TASK_PAGE.test(pathname) || ADMIN_PAGES.some(within) || pathname === "/login" || pathname === "/forbidden";
}
