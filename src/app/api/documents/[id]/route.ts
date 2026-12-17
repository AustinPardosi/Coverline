import { getSession } from "@/server/auth/session";
import { getDocumentForViewer } from "@/server/services/documentService";

export const runtime = "nodejs";

/** The stored PDF bytes, never a re-render. Broker, or the policyholder who owns the policy; anyone else gets 404. */
export async function GET(_request: Request, ctx: RouteContext<"/api/documents/[id]">) {
  const session = await getSession();
  if (!session.userId || !session.role) return new Response("Sign in to download documents.", { status: 401 });
  const document = await getDocumentForViewer((await ctx.params).id, { role: session.role, customerId: session.customerId ?? null });
  if (!document) return new Response("Document not found.", { status: 404 });
  return new Response(new Uint8Array(document.pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${document.fileName}"`, "Cache-Control": "private, no-store" },
  });
}
