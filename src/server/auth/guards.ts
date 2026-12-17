import { redirect } from "next/navigation";
import { getSession, type Role, type SessionData } from "./session";

// The proxy is only the first gate: every page and Server Action calls this again.
export async function requireRole(role: Role): Promise<SessionData> {
  const session = await getSession();
  if (!session.userId || session.role !== role) redirect("/login");
  return {
    userId: session.userId,
    role: session.role,
    customerId: session.customerId ?? null,
    name: session.name ?? "",
  };
}

// Either role: for actions both the broker and the policyholder may take (the service checks ownership).
export async function requireSignedIn(): Promise<SessionData> {
  const session = await getSession();
  if (!session.userId || !session.role) redirect("/login");
  return { userId: session.userId, role: session.role, customerId: session.customerId ?? null, name: session.name ?? "" };
}
