import { redirect } from "next/navigation";

// A placeholder screen that was never built; removed after the Dec 2026 live test. Old links land on Tasks.
export default function RemovedScreen() {
  redirect("/ops/pipeline");
}
