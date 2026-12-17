import { getSession } from "@/server/auth/session";
import { statementForViewer } from "@/server/services/statementService";

export const runtime = "nodejs";

/** The statement as of now, rendered on request. Broker, or the policyholder who owns the policy; anyone else gets 404. */
export async function GET(_request: Request, ctx: RouteContext<"/api/policies/[id]/statement">) {
  const session = await getSession();
  if (!session.userId || !session.role) return new Response("Sign in to download statements.", { status: 401 });
  const statement = await statementForViewer((await ctx.params).id, { role: session.role, customerId: session.customerId ?? null });
  if (!statement) return new Response("Policy not found.", { status: 404 });
  return new Response(new Uint8Array(statement.pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${statement.fileName}"`, "Cache-Control": "private, no-store" },
  });
}
