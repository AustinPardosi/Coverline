import { getSession } from "@/server/auth/session";
import { getCertificateForViewer } from "@/server/services/certificateService";

export const runtime = "nodejs";

/** The stored certificate PDF. Broker, or the policyholder who owns the policy; anyone else gets 404. */
export async function GET(_request: Request, ctx: RouteContext<"/api/certificates/[id]">) {
  const session = await getSession();
  if (!session.userId || !session.role) return new Response("Sign in to download certificates.", { status: 401 });
  const certificate = await getCertificateForViewer((await ctx.params).id, { role: session.role, customerId: session.customerId ?? null });
  if (!certificate) return new Response("Certificate not found.", { status: 404 });
  return new Response(new Uint8Array(certificate.pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${certificate.fileName}"`, "Cache-Control": "private, no-store" },
  });
}
