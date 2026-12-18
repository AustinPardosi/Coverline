// The single-column ledger read as double entry. Expected values are the golden statement's, worked by hand.
import { describe, expect, it } from "vitest";
import { earning, posting, trialBalance } from "../journal";
import type { Cents, LedgerType } from "../types";

const line = (type: LedgerType, amountCents: Cents) => ({ type, amountCents });
const rows = (tb: ReturnType<typeof trialBalance>) => tb.rows.map((r) => [r.account, r.debitCents, r.creditCents]);

/** GL issued and paid, Cyber from Mar 1 added and paid: the scenario's starting point. */
const paidScenario = [line("premium_charge", 365000), line("payment", -365000), line("premium_charge", 153000), line("payment", -153000)];

describe("posting: every ledger line is one journal entry, by its sign", () => {
  it.each([
    ["premium_charge", 365000, "receivable", "unearned", 365000],
    ["payment", -365000, "cash", "receivable", 365000],
    ["premium_reversal", -153000, "unearned", "receivable", 153000],
    ["premium_reversal", 184000, "receivable", "unearned", 184000], // a reinstatement reverses a return premium
    ["return_premium", -184000, "unearned", "receivable", 184000],
    ["refund", 276000, "receivable", "cash", 276000],
    ["refund_reversal", -276000, "cash", "receivable", 276000],
    ["dispute", 365000, "receivable", "cash", 365000], // the card issuer takes a payment back
    ["dispute_reversal", -365000, "cash", "receivable", 365000], // the dispute is won and the money comes back
  ] as const)("%s %i: debit %s, credit %s", (type, amount, debit, credit, amountCents) => {
    expect(posting(line(type, amount))).toEqual({ debit, credit, amountCents });
  });

  it("earning moves premium from unearned to earned; nothing earned is no entry", () => {
    expect(earning(242000)).toEqual({ debit: "unearned", credit: "earned", amountCents: 242000 });
    expect(earning(0)).toBeNull();
  });
});

describe("trialBalance: debits always equal credits", () => {
  it("as of Jul 1, fully paid, nothing changed: Cash 518000 = Unearned 276000 + Earned 242000", () => {
    const tb = trialBalance([...paidScenario.map(posting), earning(242000)!]);
    expect(rows(tb)).toEqual([
      ["cash", 518000, 0],
      ["receivable", 0, 0],
      ["unearned", 0, 276000],
      ["earned", 0, 242000],
    ]);
    expect(tb.totals).toEqual({ debitCents: 518000, creditCents: 518000 });
  });

  it("the full golden statement (10 lines), all earned by Jan 1, 2028: Cash 245500 = Earned 245500, receivable and unearned at 0", () => {
    const statement = [
      ...paidScenario,
      line("premium_reversal", -153000), // Cyber corrected to Feb 22
      line("premium_charge", 156500),
      line("payment", -3500),
      line("return_premium", -184000), // cancelled Jul 1
      line("return_premium", -92000),
      line("refund", 276000),
    ];
    const tb = trialBalance([...statement.map(posting), earning(245500)!]);
    expect(rows(tb)).toEqual([
      ["cash", 245500, 0],
      ["receivable", 0, 0],
      ["unearned", 0, 0],
      ["earned", 0, 245500],
    ]);
    expect(tb.totals).toEqual({ debitCents: 245500, creditCents: 245500 });
  });

  it("a credit owed to the customer is on the credit side of receivable: Cyber corrected to Mar 8, not refunded", () => {
    const tb = trialBalance([...paidScenario, line("premium_reversal", -153000), line("premium_charge", 149500)].map(posting));
    expect(rows(tb)).toEqual([
      ["cash", 518000, 0],
      ["receivable", 0, 3500],
      ["unearned", 0, 514500],
      ["earned", 0, 0],
    ]);
    expect(tb.totals).toEqual({ debitCents: 518000, creditCents: 518000 });
  });
});
