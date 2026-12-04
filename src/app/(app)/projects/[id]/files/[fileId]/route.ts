import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { profitabilityEnabled } from "@/lib/deploy";
import { canSeeProjectFinance } from "@/lib/projects";

// An uploaded project file (Invoices tab). Only people who can see the project's money may open it. PDFs and images
// open in the browser; other types, or ?download=1, download.
const INLINE = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

export async function GET(request: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  if (!profitabilityEnabled()) return new Response("Not found.", { status: 404 });
  const user = await getCurrentUser();
  if (!user) return new Response("Sign in to open this file.", { status: 401 });
  const { id, fileId } = await params;
  const file = await db.projectFile.findFirst({ where: { id: fileId, projectId: id } });
  if (!file || !(await canSeeProjectFinance(user, id))) return new Response("Not found.", { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1" || !INLINE.has(file.mimeType);
  const ascii = file.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(file.data.length),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
