import { and, asc, eq, inArray, max, min, sql } from "drizzle-orm";
import { COMMISSION_RATE, commissionCents } from "@/domain/commission";
import { daysBetween } from "@/domain/dates";
import { earnedPremium, PREMIUM_TYPES, reportDates } from "@/domain/earned";
import { InvalidDateError } from "@/domain/errors";
import { earning, posting, trialBalance } from "@/domain/journal";
import type { IsoDate } from "@/domain/types";
import { formatDate } from "@/lib/format";
import { db } from "@/server/db/client";
import { customers, ledgerEntries, policies, policyTransactions } from "@/server/db/schema";
import { loadState } from "./policyService";

/** The first term start and the last term end in the book, or null with no policies: where the earned premium report can open. */
export async function bookSpan(): Promise<{ start: IsoDate; end: IsoDate } | null> {
  const [span] = await db.select({ start: min(policies.termStartDate), end: max(policies.termEndDate) }).from(policies);
  return span.start && span.end ? { start: span.start, end: span.end } : null;
}

/**
 * A report page's date and data: the date asked for in the URL, else where the book opens (reportDates). A date that
 * does not exist comes back as its error message, not a crash.
 */
export async function asOfReport<T>(asked: string | string[] | undefined, load: (asOf: IsoDate) => Promise<T>) {
  const today = new Date().toISOString().slice(0, 10); // where the page opens from; the engine is always given its date
  const { asOf: opensOn, presets } = reportDates(today, await bookSpan());
  const picked = typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked);
  const asOf = picked ? asked : opensOn;
  try {
    return { today, presets, picked, asOf, report: await load(asOf), error: null };
  } catch (e) {
    if (!(e instanceof InvalidDateError)) throw e;
    return { today, presets, picked, asOf, report: null, error: e.message };
  }
}

/** Every policy with its customer and its state, oldest policy first. */
// ponytail: one state load per policy; a summary query when the book outgrows a few hundred policies.
async function loadBook() {
  const rows = await db
    .select({ id: policies.id, policyNumber: policies.policyNumber, status: policies.status, legalName: customers.legalName })
    .from(policies)
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .orderBy(asc(policies.policyNumber));
  return Promise.all(rows.map(async (row) => ({ ...row, state: await loadState(db, row.id) })));
}

/** Policy premium, earned and unearned for every policy as of a date, oldest policy first, with book totals. */
export async function earnedPremiumReport(asOf: IsoDate) {
  daysBetween(asOf, asOf); // InvalidDateError for a date that does not exist, even with an empty book
  const book = (await loadBook()).map(({ state, ...row }) => ({ ...row, ...earnedPremium(state, asOf) }));
  const total = (key: "premiumCents" | "earnedCents" | "unearnedCents") => book.reduce((sum, p) => sum + p[key], 0);
  return { asOf, policies: book, totals: { premiumCents: total("premiumCents"), earnedCents: total("earnedCents"), unearnedCents: total("unearnedCents") } };
}

/**
 * The whole book as double entry: every ledger line posted so far as a journal entry (by its sign), then each policy's
 * premium earned by the date, and the trial balance of the four accounts. Derived, never stored, so it always agrees
 * with the statements, the earned premium report (earned) and the policy list (receivable = the balances).
 */
export async function journalReport(asOf: IsoDate) {
  daysBetween(asOf, asOf);
  const entries = (await loadBook()).flatMap(({ policyNumber, state }) => {
    const earned = earning(earnedPremium(state, asOf).earnedCents);
    return [
      ...state.entries.map((line) => ({ policyNumber, lineDisplayId: line.displayId as string | null, effectiveDate: line.effectiveDate, description: line.description, ...posting(line) })),
      ...(earned ? [{ policyNumber, lineDisplayId: null, effectiveDate: asOf, description: `Premium earned by ${formatDate(asOf)}`, ...earned }] : []),
    ];
  });
  return { asOf, entries, trialBalance: trialBalance(entries) };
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
