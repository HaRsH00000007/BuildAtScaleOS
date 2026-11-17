import { redirect } from "next/navigation";
import { readParams, withParams, type SearchParams } from "@/lib/url";

// New task opens as a popup over the Tasks screen (UI handoff, NewTask.html). Old links to this page land there,
// keeping the project they were opened for.
export default async function NewTaskPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await readParams(searchParams);
  redirect(withParams("/ops/pipeline", {}, { new: "1", projectId: params.projectId }));
}
