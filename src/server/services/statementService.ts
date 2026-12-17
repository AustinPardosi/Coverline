import type { Role } from "@/server/auth/session";
import { renderStatement } from "@/pdf/Statement";
import { getPolicyWorkspace } from "./policyService";
import { traceStatement } from "./traceService";

/**
 * The policy's statement as of `now`, as a PDF, for the broker or the policyholder whose customer owns the policy;
 * anyone else gets null. Rendered on request and never stored: it is a point-in-time view, not a transaction's document.
 */
export async function statementForViewer(policyId: string, viewer: { role: Role; customerId: string | null }, now = new Date()) {
  const ws = await getPolicyWorkspace(policyId);
  if (!ws || (viewer.role !== "broker" && ws.customer.id !== viewer.customerId)) return null;
  const pdf = await renderStatement({
    head: { policyNumber: ws.policy.policyNumber, recordedAt: now, insured: ws.customer },
    term: { start: ws.policy.termStart, end: ws.policy.termEnd },
    cancelled: ws.policy.status === "cancelled",
    premiumCents: ws.premiumCents,
    balanceCents: ws.balanceCents,
    pending: ws.payments.filter((p) => p.status === "pending"),
    lines: traceStatement(ws, "policyholder").map((t, i) => ({
      date: ws.statement[i].effectiveDate,
      title: t.title,
      formula: t.formula,
      amountCents: t.amountCents,
      balanceCents: t.balanceAfterCents,
      replaced: ws.statement[i].reversedByDisplayId !== null,
    })),
  });
  return { pdf, fileName: `${ws.policy.policyNumber}-statement-${now.toISOString().slice(0, 10)}.pdf` };
}
