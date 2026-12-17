"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { returnTo } from "@/lib/returnTo";
import { getSession, homeFor } from "@/server/auth/session";
import { authenticate } from "@/server/services/userService";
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

  const user = await authenticate(input.data.email, input.data.password);
  if (!user) {
    return { ok: false, error: { code: "invalid_credentials", message: "That email and password don't match." } };
  }

  const session = await getSession();
  session.userId = user.id;
  session.role = user.role;
  session.customerId = user.customerId;
  session.name = user.name;
  await session.save();
  redirect(returnTo(homeFor(user.role), formData.get("next")));
}

export async function signOut() {
  (await getSession()).destroy();
  redirect("/login");
}
