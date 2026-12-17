import { ActionButton } from "@/components/ActionButton";
import { createScenarioPolicy } from "@/server/actions/policyActions";
import { requireRole } from "@/server/auth/guards";

export default async function Page() {
  await requireRole("broker");
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">Policies</h1>
        <ActionButton action={createScenarioPolicy} label="New scenario policy" pendingLabel="Creating and paying…" />
      </div>
      <p className="text-sm text-muted-foreground">
        New scenario policy: a fresh copy of the test scenario for Acme Robotics (General Liability from Jan 1 2027, Cyber from Mar 1), fully paid with
        Stripe test cards. No email is sent.
      </p>
      <p className="text-sm text-muted-foreground">Policy list with search and KPIs arrives in #5.</p>
    </div>
  );
}
