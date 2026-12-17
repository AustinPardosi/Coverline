"use client";

import { Briefcase, Building, CircleAlert } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { signIn } from "@/server/actions/authActions";

const DEMOS = [
  { email: DEMO_BROKER_EMAIL, label: "Continue as broker", hint: "Issue, change and cancel policies", icon: Briefcase },
  { email: DEMO_POLICYHOLDER_EMAIL, label: "Continue as policyholder", hint: "Acme Robotics: pay and read the statement", icon: Building },
];

/** `next`: the page to return to after sign-in, checked by the action (only within the user's own area). */
export function LoginForm({ next }: { next?: string }) {
  const back = next && <input type="hidden" name="next" value={next} />;
  const [state, formAction, pending] = useActionState(signIn, null);

  return (
    <div className="space-y-6">
      {/* Same sign-in action, with the demo credentials filled in. */}
      <div className="grid gap-2">
        {DEMOS.map(({ email, label, hint, icon: Icon }) => (
          <form key={email} action={formAction}>
            <input type="hidden" name="email" value={email} />
            <input type="hidden" name="password" value={DEMO_PASSWORD} />
            {back}
            <button
              type="submit"
              disabled={pending}
              className="group flex w-full items-center gap-3 rounded-md border border-line-strong/50 bg-surface px-4 py-3 text-left transition-colors hover:border-brand hover:bg-brand-tint/40 disabled:opacity-50"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-tint text-brand">
                <Icon className="size-[18px]" strokeWidth={1.75} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{label}</span>
                <span className="block truncate text-xs text-ink-muted">{hint}</span>
              </span>
            </button>
          </form>
        ))}
      </div>

      <div className="flex items-center gap-3 text-label text-ink-muted">
        <span className="h-px flex-1 bg-line" />
        or sign in with email
        <span className="h-px flex-1 bg-line" />
      </div>

      <form action={formAction} className="space-y-4">
        {back}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" autoComplete="username" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input id="password" name="password" type="password" autoComplete="current-password" required />
        </div>
        {state && !state.ok && (
          <p role="alert" className="flex items-center gap-2 text-sm text-status-failed">
            <CircleAlert className="size-4" strokeWidth={1.75} />
            {state.error.message}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </div>
  );
}
