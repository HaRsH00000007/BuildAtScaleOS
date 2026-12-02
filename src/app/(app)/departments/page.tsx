import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth";

// Departments moved into Settings › Departments (a Harmony-style list with managers, designations and people). Task
// types are edited under Settings › Lists. Old links land there.
export default async function DepartmentsPage() {
  await requirePermission("people.manage");
  redirect("/settings?tab=departments");
}
