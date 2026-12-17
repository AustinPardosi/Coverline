// The policyholder's area: their customer's policies, in plain words.
import { formatDate } from "@/lib/format";
import { getPolicyWorkspace, listCustomerPolicies, type PolicyWorkspace } from "./policyService";

/** The policy's coverages that are not replaced, one sentence each. */
export function coverageInWords(coverages: PolicyWorkspace["coverages"]): string[] {
  return coverages
    .filter((c) => !c.supersededBy)
    .map((c) =>
      c.effectiveDate === c.endDate // a cancellation ends it on its start date at the latest
        ? `${c.name} (${c.limitLabel}) was cancelled before it started.`
        : `${c.name} (${c.limitLabel}) from ${formatDate(c.effectiveDate)} to ${formatDate(c.endDate)}.`,
    );
}

/** The policyholder's home: one card per policy of their own customer, oldest first. */
// ponytail: one workspace load per policy; a customer has a handful. Add a summary query if that grows.
export async function listPolicyholderPolicies(customerId: string) {
  const rows = await listCustomerPolicies(customerId);
  return Promise.all(
    rows.map(async ({ id }) => {
      const ws = (await getPolicyWorkspace(id))!;
      const { policyNumber, status, termStart, termEnd, cancelEffectiveDate } = ws.policy;
      const latest = ws.documents.at(-1);
      return {
        id,
        policyNumber,
        status,
        termStart,
        termEnd,
        cancelEffectiveDate,
        coverage: coverageInWords(ws.coverages),
        balanceCents: ws.balanceCents,
        payableNowCents: ws.payableNowCents,
        pendingPayments: ws.payments.filter((p) => p.status === "pending").map((p) => ({ id: p.id, amountCents: p.amountCents, method: p.method, createdAt: p.createdAt })),
        latestDocument: latest ? { id: latest.id, kind: latest.kind, createdAt: latest.createdAt } : null,
      };
    }),
  );
}

export type PolicyholderPolicy = Awaited<ReturnType<typeof listPolicyholderPolicies>>[number];
