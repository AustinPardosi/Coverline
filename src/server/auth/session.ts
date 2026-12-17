import { getIronSession, type SessionOptions } from "iron-session";
import { cookies } from "next/headers";

export type Role = "broker" | "policyholder";

export type SessionData = {
  userId: string;
  role: Role;
  customerId: string | null; // policyholders only
  name: string;
};

export const sessionOptions: SessionOptions = {
  cookieName: "coverline_session",
  password: process.env.SESSION_SECRET!,
  ttl: 60 * 60 * 24 * 7,
  cookieOptions: { secure: process.env.NODE_ENV === "production", httpOnly: true, sameSite: "lax" },
};

export async function getSession() {
  return getIronSession<SessionData>(await cookies(), sessionOptions);
}

export function homeFor(role: Role) {
  return role === "broker" ? "/broker" : "/account";
}
