import { redirect } from "next/navigation";

// The old My Tasks board was folded into Tasks (live test, Dec 2026: one place for tasks). Old links land there.
export default function MyTasksPage() {
  redirect("/ops/pipeline?scope=mine");
}
