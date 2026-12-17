// First gate only: pages and Server Actions check the session again (requireRole).
// Lives in src/ because Next looks for proxy.ts at the same level as app/.
import { getIronSession, nextProxyCookies } from "iron-session";
import { NextResponse, type NextRequest } from "next/server";
import { homeFor, sessionOptions, type SessionData } from "@/server/auth/session";

export async function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const session = await getIronSession<SessionData>(nextProxyCookies(request, response), sessionOptions);
  if (!session.role) {
    // Back to this page after sign-in (a copied payment link lands on the policy, not the home page).
    const login = new URL("/login", request.url);
    login.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
    return NextResponse.redirect(login);
  }

  const area = request.nextUrl.pathname.startsWith("/broker") ? "broker" : "policyholder";
  if (session.role !== area) return NextResponse.redirect(new URL(homeFor(session.role), request.url));
  return response;
}

export const config = { matcher: ["/broker/:path*", "/account/:path*"] };
