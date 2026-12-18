// The single-column ledger read as double entry. Nothing is stored twice: every journal entry is derived from a ledger
// line by its sign, so the books cannot drift from the statement the customer sees.
import type { Cents, LedgerType } from "./types";

/** Cash and premium receivable are assets (debit-normal); unearned premium is a liability and earned premium is revenue (credit-normal). */
export type Account = "cash" | "receivable" | "unearned" | "earned";

export const ACCOUNTS: Record<Account, { name: string; note: string }> = {
  cash: { name: "Cash at Stripe", note: "Succeeded payments, less refunds and disputes" },
  receivable: { name: "Premium receivable", note: "What customers owe; a credit side is what we owe them" },
  unearned: { name: "Unearned premium", note: "Premium for cover still to give" },
  earned: { name: "Earned premium", note: "Premium for cover already given" },
};

export interface Posting {
  debit: Account;
  credit: Account;
  amountCents: Cents; // always positive
}

const MONEY = new Set<LedgerType>(["payment", "refund", "refund_reversal", "dispute", "dispute_reversal"]);

/**
 * One ledger line as one journal entry. A positive line (the customer owes more) debits premium receivable, a negative
 * one credits it. The other side is cash for money that moved and unearned premium for premium written or returned.
 */
export function posting(line: { type: LedgerType; amountCents: Cents }): Posting {
  const other: Account = MONEY.has(line.type) ? "cash" : "unearned";
  const amountCents = Math.abs(line.amountCents);
  return line.amountCents > 0 ? { debit: "receivable", credit: other, amountCents } : { debit: other, credit: "receivable", amountCents };
}

/** Premium earned by a date (earnedPremium) moves from unearned to earned. Nothing earned is no entry. */
export function earning(earnedCents: Cents): Posting | null {
  return earnedCents > 0 ? { debit: "unearned", credit: "earned", amountCents: earnedCents } : null;
}

/** Each account's net, on the side it falls. Debits always equal credits, because every posting has both. */
export function trialBalance(postings: Posting[]) {
  const net = new Map<Account, Cents>(Object.keys(ACCOUNTS).map((a) => [a as Account, 0]));
  for (const p of postings) {
    net.set(p.debit, net.get(p.debit)! + p.amountCents);
    net.set(p.credit, net.get(p.credit)! - p.amountCents);
  }
  const rows = [...net].map(([account, cents]) => ({ account, ...ACCOUNTS[account], debitCents: Math.max(cents, 0), creditCents: Math.max(-cents, 0) }));
  const total = (key: "debitCents" | "creditCents") => rows.reduce((sum, r) => sum + r[key], 0);
  return { rows, totals: { debitCents: total("debitCents"), creditCents: total("creditCents") } };
}
