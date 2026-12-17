import { compare } from "bcryptjs";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";

/** The user with this email and password, or null. Emails are stored lower-cased. */
export async function authenticate(email: string, password: string) {
  const [user] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
  if (!user || !(await compare(password, user.passwordHash))) return null;
  return { id: user.id, role: user.role, customerId: user.customerId, name: user.name };
}
