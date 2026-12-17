import type { Metadata } from "next";
import { requireRole } from "@/server/auth/guards";
import { NewPolicyForm } from "./new-policy-form";

export const metadata: Metadata = { title: "New policy · Coverline" };

export default async function NewPolicyPage() {
  await requireRole("broker");
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-display">New policy</h1>
        <p className="text-sm text-ink-muted">
          Create the customer and issue Startup Liability for a 12-month term. The customer gets a policyholder login.
        </p>
      </div>
      <NewPolicyForm />
    </div>
  );
}
