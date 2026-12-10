// Display labels. Task states use the platform's wording (verified on the Work In Harmony demo).
// The UI handoff's names (buildatscale-os-ui.zip) for the same statuses; used across the app.
export const TASK_STATUS_LABEL = {
  PIPELINE: "Backlog",
  IN_PROGRESS: "In Progress",
  PENDING_APPROVAL: "Under Review",
  CLIENT_REVIEW: "Client Review",
  REJECTED: "Revisions",
  ON_HOLD: "On hold",
  COMPLETED: "Done",
  DECLINED: "Declined",
  CANCELLED: "Cancelled",
} as const;

// Harmony's project type and finance wording (V, from the platform's labels).
export const BILLING_LABEL = { RETAINER: "Retainer", PROJECT: "Project", PAY_AS_YOU_GO: "Pay as you go" } as const;
export const FINANCE_KIND_LABEL = { OTHER_INCOME: "Other income", DIRECT_EXPENSE: "Direct expense", ADHOC_EXPENSE: "Ad-hoc expense" } as const;
