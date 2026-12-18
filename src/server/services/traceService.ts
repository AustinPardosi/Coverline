// The trace drawer and "Why this amount?": every statement line explained from its calc, its description and the records behind it.
// The broker gets IDs, Stripe and Mailtrap references; the policyholder gets the same numbers in plain words.
import { proRata } from "@/domain/money";
import { glLimitOf, rate, SHORT_RATE } from "@/domain/rating";
import type { Cents, CoverageCode } from "@/domain/types";
import { formatDate, formatFormula, formatMoment, formatMoney, formatRating, shortLimit, TRANSACTION_LABEL, WHAT_HAPPENED } from "@/lib/format";
import type { PolicyWorkspace } from "./policyService";

export type Audience = "broker" | "policyholder";

export type Trace = {
  lineId: string;
  displayId: string | null; // broker only
  title: string;
  amountCents: number;
  sentence: string;
  formula: string | null;
  facts: { label: string; value: string }[];
  balanceBeforeCents: number;
  balanceAfterCents: number;
};


const how = (p: { method: string | null }) => (p.method === "us_bank_account" ? "bank" : "card");

export function traceStatement(ws: PolicyWorkspace, audience: Audience): Trace[] {
  const broker = audience === "broker";
  const byId = new Map(ws.statement.map((l) => [l.id, l]));
  const txns = new Map(ws.timeline.map((t) => [t.id, t]));
  const coverages = new Map(ws.coverages.map((c) => [c.id, c]));
  const payments = new Map(ws.payments.map((p) => [p.id, p]));
  const refunds = new Map(ws.refunds.map((r) => [r.id, r]));
  const mailtrapIds = new Map(ws.documents.flatMap((d) => (d.email?.mailtrapMessageId ? [[d.transactionId, d.email.mailtrapMessageId] as const] : [])));

  return ws.statement.map((line) => {
    const amount = line.amountCents;
    const money = formatMoney(Math.abs(amount));
    const coverage = line.coverageId ? coverages.get(line.coverageId) : undefined;
    // After a limit change a coverage has stretches at different limits: name the limit so they read apart.
    const limit = coverage && ws.coverages.some((o) => o.code === coverage.code && o.limitLabel !== coverage.limitLabel) ? coverage.limitLabel : null;
    const name = coverage ? (limit ? `${coverage.name} (${shortLimit(limit)})` : coverage.name) : "";
    const payment = line.paymentId ? payments.get(line.paymentId) : undefined;
    const refund = line.refundId ? refunds.get(line.refundId) : undefined;
    const refundedPayment = refund && payments.get(refund.paymentId);
    // A failed refund is caused by Stripe's answer, not by the cancellation that started the refund.
    const txn = line.transactionId && line.type !== "refund_reversal" ? txns.get(line.transactionId) : undefined;
    const c = line.calc;

    let title = line.description;
    let sentence = line.description;
    let formula: string | null = null;
    let rated: string | null = null;
    switch (line.type) {
      case "premium_charge":
        if (!c) break;
        title = `${name} premium`;
        sentence = `${name} from ${formatDate(c.from)} to ${formatDate(c.to)} is ${c.coveredDays} days of a ${c.termDays}-day term.`;
        formula = `${formatFormula(c)} = ${formatMoney(amount)}`;
        rated = coverage ? ratedOnRevenue(coverage, ws.policy.annualRevenueCents, c.annualPremiumCents) : null;
        break;
      case "premium_reversal":
        if (!c) break;
        if (c.chargedCents !== undefined) {
          // A reinstatement reverses a return premium: the unused days' premium is charged again.
          title = broker ? `${name} return premium reversed` : `${name} returned premium charged again`;
          sentence = `Reinstating takes back the ${money} returned for ${name}'s unused days from ${formatDate(c.to)}, so it is charged again.`;
          formula = `${formatFormula(c, line.type)} = ${formatMoney(amount)}`;
          break;
        }
        title = broker ? `${name} premium reversed` : `Earlier ${name} charge taken back`;
        sentence = `Takes back the earlier ${name} charge for ${formatDate(c.from)} to ${formatDate(c.to)} (${c.coveredDays} days) in full.`;
        formula = `${formatFormula(c, line.type)} = ${formatMoney(amount)}`;
        break;
      case "return_premium": {
        if (!c || c.chargedCents === undefined) break;
        const charged = formatMoney(c.chargedCents);
        title = broker ? `${name} return premium` : `${name}, unused days returned`;
        const inForce = `${name} was in force from ${formatDate(c.from)} to ${formatDate(c.to)}, ${c.coveredDays} days of a ${c.termDays}-day term`;
        const asked = broker ? "The insured asked to cancel" : "You asked to cancel";
        const proRataEarned = proRata(c.annualPremiumCents, c.coveredDays, c.termDays);
        sentence =
          c.coveredDays === 0
            ? `${name} was cancelled before it started, so all ${charged} charged comes back.`
            : c.rule === "short_rate"
              ? `${inForce}, which earns ${formatMoney(proRataEarned)} pro-rata. ` +
                `${asked}, so short-rate applies: ${SHORT_RATE.returnPercent}% of the unused ${formatMoney(c.chargedCents - proRataEarned)} comes back.`
              : c.rule === "minimum_earned"
                ? `${inForce}. ${asked}, so the minimum earned premium applies: ` +
                  `${SHORT_RATE.minimumEarnedPercent}% of the ${charged} charged is kept, and the other ${money} comes back.`
                : `${inForce}. That earns ${formatMoney(c.chargedCents + amount)} of the ${charged} charged; the other ${money} comes back.`;
        formula = `${formatFormula(c)} = ${formatMoney(amount)}`;
        break;
      }
      case "payment":
        if (!payment) break;
        title = broker ? "Payment" : "Your payment";
        sentence = broker ? `${payment.displayId} by ${how(payment)}: ${money} received.` : `Your ${how(payment)} payment of ${money} was received.`;
        break;
      case "refund":
        if (!refund || !refundedPayment) break;
        title = broker ? "Refund" : "Refund to you";
        sentence = broker ? `${refund.displayId} sends ${money} back to the ${how(refundedPayment)} used for ${refund.paymentDisplayId}.` : `${money} sent back to your ${how(refundedPayment)}.`;
        break;
      case "dispute":
        if (!payment) break;
        title = broker ? "Payment disputed" : "Payment taken back by your bank";
        sentence = broker
          ? `The cardholder disputed ${payment.displayId} as ${payment.disputeReason}, so the card issuer took the ${money} back and it is due again.`
          : `Your bank took back your ${money} ${how(payment)} payment after a dispute, so it is due again.`;
        break;
      case "dispute_reversal":
        if (!payment) break;
        title = broker ? "Dispute won" : "Dispute closed";
        sentence = broker
          ? `The card issuer decided the dispute on ${payment.displayId} for us and returned the ${money}, so the payment counts again.`
          : `The dispute on your ${money} ${how(payment)} payment was closed and the money came back, so that payment counts again.`;
        break;
      case "refund_reversal":
        if (!refund || !refundedPayment) break;
        title = broker ? "Refund failed" : "Refund did not go through";
        sentence = broker
          ? `${refund.displayId} failed after Stripe first reported it succeeded${refund.failureReason ? ` (${refund.failureReason})` : ""}, so the ${money} credit is back.`
          : `The ${money} refund to your ${how(refundedPayment)} did not go through, so it is back as a credit on your policy.`;
        break;
    }

    const effective = `${formatDate(line.effectiveDate)} · recorded ${formatMoment(line.postedAt)}`;
    const facts: { label: string; value: string | null | undefined }[] = broker
      ? [
          { label: "Caused by", value: causedBy() },
          { label: "Effective", value: effective },
          { label: "Rated on revenue", value: rated },
          { label: "By", value: txn?.actorName },
          { label: "Reason", value: txn?.reason },
          { label: "Linked lines", value: linked().join(" · ") },
          { label: "Stripe", value: line.type.startsWith("dispute") ? payment?.stripeDisputeId : (payment?.stripePaymentIntentId ?? refund?.stripeRefundId) },
          { label: "Mailtrap", value: txn && mailtrapIds.get(txn.id) },
        ]
      : [
          { label: "What happened", value: txn && WHAT_HAPPENED[txn.type] },
          { label: "Effective", value: effective },
          { label: "Rated on revenue", value: rated },
          { label: "Reason", value: txn?.reason },
        ];

    return {
      lineId: line.id,
      displayId: broker ? line.displayId : null,
      title,
      amountCents: amount,
      sentence,
      formula,
      facts: facts.filter((f): f is { label: string; value: string } => Boolean(f.value)),
      balanceBeforeCents: line.balanceCents - amount,
      balanceAfterCents: line.balanceCents,
    };

    function causedBy() {
      if (txn) return `${txn.displayId} · ${TRANSACTION_LABEL[txn.type]}`;
      if (payment) return `${payment.displayId} · ${how(payment) === "bank" ? "Bank" : "Card"} payment, ${payment.status}`;
      if (refund) return `${refund.displayId} · Refund, ${refund.status}`;
      return null;
    }

    function linked() {
      const parts: string[] = [];
      if (line.reversesEntryId) parts.push(`Reverses ${byId.get(line.reversesEntryId)!.displayId}`);
      if (line.type === "premium_charge" && line.transactionId) {
        // A correction's new charge replaces the charge its reversal takes back (same coverage code).
        for (const rev of ws.statement) {
          if (rev.type !== "premium_reversal" || rev.transactionId !== line.transactionId || !rev.reversesEntryId) continue;
          if (byId.get(rev.reversesEntryId)!.type !== "premium_charge") continue; // a reinstatement also reverses the return premium
          if (coverages.get(rev.coverageId!)?.code !== coverage?.code) continue;
          parts.push(`Replaces ${byId.get(rev.reversesEntryId)!.displayId} (reversed by ${rev.displayId})`);
        }
      }
      if (line.type === "refund" && refund) {
        const paid = ws.statement.find((l) => l.type === "payment" && l.paymentId === refund.paymentId);
        if (paid) parts.push(`Refunds ${paid.displayId} (${refund.paymentDisplayId})`);
      }
      if (line.type === "dispute" && payment) {
        const paid = ws.statement.find((l) => l.type === "payment" && l.paymentId === payment.id);
        if (paid) parts.push(`Takes back ${paid.displayId} (${payment.displayId})`);
      }
      if (line.type === "payment") {
        for (const l of ws.statement) if (l.type === "dispute" && l.paymentId === line.paymentId) parts.push(`Disputed by ${l.displayId}`);
        for (const l of ws.statement) {
          const r = l.type === "refund" && l.refundId ? refunds.get(l.refundId) : undefined;
          if (r?.paymentId === line.paymentId) parts.push(`Refunded by ${l.displayId} (${r.displayId})`);
        }
      }
      if (line.reversedByDisplayId) parts.push(`Reversed by ${line.reversedByDisplayId}`);
      return parts;
    }
  });
}

/** The worksheet line behind a charge's annual premium; null if today's rating would not give the premium on the row. */
function ratedOnRevenue(coverage: { code: CoverageCode; limitLabel: string }, revenueCents: Cents, annualPremiumCents: Cents): string | null {
  const r = rate(coverage.code, revenueCents, glLimitOf(coverage.limitLabel));
  return r.annualCents === annualPremiumCents ? formatRating(r) : null;
}
