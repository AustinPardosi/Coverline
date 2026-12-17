// First gate only: pages and Server Actions check the session again (requireRole).
// Lives in src/ because Next looks for proxy.ts at the same level as app/.
import { getIronSession, nextProxyCookies } from "iron-session";
import { NextResponse, type NextRequest } from "next/server";
import { homeFor, sessionOptions, type SessionData } from "@/server/auth/session";

export async function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const session = await getIronSession<SessionData>(nextProxyCookies(request, response), sessionOptions);
  if (!session.role) return NextResponse.redirect(new URL("/login", request.url));

  const area = request.nextUrl.pathname.startsWith("/broker") ? "broker" : "policyholder";
  if (session.role !== area) return NextResponse.redirect(new URL(homeFor(session.role), request.url));
  return response;
}

export const config = { matcher: ["/broker/:path*", "/account/:path*"] };
