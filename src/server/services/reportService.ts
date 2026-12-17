import { and, asc, eq, inArray, max, min, sql } from "drizzle-orm";
import { COMMISSION_RATE, commissionCents } from "@/domain/commission";
import { daysBetween } from "@/domain/dates";
import { earnedPremium } from "@/domain/earned";
import type { IsoDate } from "@/domain/types";
import { db } from "@/server/db/client";
import { customers, ledgerEntries, policies, policyTransactions } from "@/server/db/schema";
import { loadState, PREMIUM_TYPES } from "./policyService";

/** The first term start and the last term end in the book, or null with no policies: where the earned premium report can open. */
export async function bookSpan(): Promise<{ start: IsoDate; end: IsoDate } | null> {
  const [span] = await db.select({ start: min(policies.termStartDate), end: max(policies.termEndDate) }).from(policies);
  return span.start && span.end ? { start: span.start, end: span.end } : null;
}

/** Policy premium, earned and unearned for every policy as of a date, oldest policy first, with book totals. */
// ponytail: one state load per policy; a summary query when the book outgrows a few hundred policies.
export async function earnedPremiumReport(asOf: IsoDate) {
  daysBetween(asOf, asOf); // InvalidDateError for a date that does not exist, even with an empty book
  const rows = await db
    .select({ id: policies.id, policyNumber: policies.policyNumber, status: policies.status, legalName: customers.legalName })
    .from(policies)
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .orderBy(asc(policies.policyNumber));
  const book = await Promise.all(rows.map(async (row) => ({ ...row, ...earnedPremium(await loadState(db, row.id), asOf) })));
  const total = (key: "premiumCents" | "earnedCents" | "unearnedCents") => book.reduce((sum, p) => sum + p[key], 0);
  return { asOf, policies: book, totals: { premiumCents: total("premiumCents"), earnedCents: total("earnedCents"), unearnedCents: total("unearnedCents") } };
}

/**
 * The broker's commission on every transaction, policy by policy in transaction order: the premium the transaction
 * wrote (its charges, reversals and return premiums) and 15% of it. A negative line is a chargeback.
 */
// ponytail: whole book on one page; a recorded-date filter when commission statements are monthly.
export async function commissionReport() {
  const rows = await db
    .select({
      policyId: policies.id,
      policyNumber: policies.policyNumber,
      legalName: customers.legalName,
      transactionDisplayId: policyTransactions.displayId,
      type: policyTransactions.type,
      effectiveDate: policyTransactions.effectiveDate,
      recordedAt: policyTransactions.recordedAt,
      premiumCents: sql<number>`coalesce(sum(${ledgerEntries.amountCents}), 0)::bigint`.mapWith(Number),
    })
    .from(policyTransactions)
    .innerJoin(policies, eq(policies.id, policyTransactions.policyId))
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .leftJoin(
      ledgerEntries,
      and(eq(ledgerEntries.transactionId, policyTransactions.id), inArray(ledgerEntries.type, [...PREMIUM_TYPES])),
    )
    .groupBy(policyTransactions.id, policies.id, customers.id)
    .orderBy(asc(policies.policyNumber), asc(policyTransactions.seq));
  const transactions = rows.map((row) => ({ ...row, commissionCents: commissionCents(row.premiumCents) }));
  const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
  const commissions = transactions.map((t) => t.commissionCents);
  return {
    rate: COMMISSION_RATE.label,
    transactions,
    totals: {
      premiumCents: sum(transactions.map((t) => t.premiumCents)),
      commissionCents: sum(commissions),
      chargebackCents: sum(commissions.filter((c) => c < 0)),
    },
  };
}
