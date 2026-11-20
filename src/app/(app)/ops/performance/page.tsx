import { redirect } from "next/navigation";

// The Ops Tracker's Performance screen is now My performance (UI handoff: Performance.html).
export default function OpsPerformancePage() {
  redirect("/performance");
}
