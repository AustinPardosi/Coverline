import type { Metadata } from "next";
import { ReconciliationPanel } from "@/components/ReconciliationPanel";
import { requireRole } from "@/server/auth/guards";

export const metadata: Metadata = { title: "Reconciliation · Coverline" };

export default async function Page() {
  await requireRole("broker");
  return (
    <div className="space-y-6">
      <div className="max-w-2xl space-y-1">
        <h1 className="text-display">Stripe reconciliation</h1>
        <p className="text-sm text-ink-muted">
          Checks every payment, refund and card dispute against Stripe: its status, its amount, and the ledger lines that status should have posted. A row Stripe moved on without
          telling us (a missed webhook) can be repaired here, the same way the webhook would have applied it.
        </p>
      </div>
      <ReconciliationPanel />
    </div>
  );
}
