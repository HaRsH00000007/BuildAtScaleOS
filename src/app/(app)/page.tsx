import { redirect } from "next/navigation";

// BuildAtScaleOS opens on Home (UI handoff: Main.html).
export default function HomePage() {
  redirect("/home");
}
