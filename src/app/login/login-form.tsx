"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { signIn } from "@/server/actions/authActions";

export function LoginForm() {
  const [state, formAction, pending] = useActionState(signIn, null);

  return (
    <div className="space-y-6">
      <form action={formAction} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" autoComplete="username" required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input id="password" name="password" type="password" autoComplete="current-password" required />
        </div>
        {state && !state.ok && (
          <p role="alert" className="text-sm text-destructive">
            {state.error.message}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </Button>
      </form>

      {/* Same sign-in action, with the demo credentials filled in. */}
      <div className="grid grid-cols-2 gap-2">
        {[
          { email: DEMO_BROKER_EMAIL, label: "Continue as broker" },
          { email: DEMO_POLICYHOLDER_EMAIL, label: "Continue as policyholder" },
        ].map(({ email, label }) => (
          <form key={email} action={formAction}>
            <input type="hidden" name="email" value={email} />
            <input type="hidden" name="password" value={DEMO_PASSWORD} />
            <Button type="submit" variant="outline" className="w-full whitespace-normal" disabled={pending}>
              {label}
            </Button>
          </form>
        ))}
      </div>
    </div>
  );
}
