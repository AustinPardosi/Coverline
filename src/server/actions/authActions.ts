"use server";

import { compare } from "bcryptjs";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getSession, homeFor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import type { ActionResult } from "./result";

const SignInInput = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1),
});

// Success redirects, so the only value this returns is a failure.
export async function signIn(_prev: ActionResult<never> | null, formData: FormData): Promise<ActionResult<never>> {
  const input = SignInInput.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!input.success) {
    return { ok: false, error: { code: "invalid_input", message: "Enter your email and password." } };
  }

  const [user] = await db.select().from(users).where(eq(users.email, input.data.email));
  if (!user || !(await compare(input.data.password, user.passwordHash))) {
    return { ok: false, error: { code: "invalid_credentials", message: "That email and password don't match." } };
  }

  const session = await getSession();
  session.userId = user.id;
  session.role = user.role;
  session.customerId = user.customerId;
  session.name = user.name;
  await session.save();
  redirect(homeFor(user.role));
}

export async function signOut() {
  (await getSession()).destroy();
  redirect("/login");
}
