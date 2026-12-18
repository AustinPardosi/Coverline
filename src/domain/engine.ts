// The policy engine: pure functions from policy state to a plan. No database, network, clock or env.
// Preview and Confirm call the same function, so the broker sees exactly what will post.
import { daysBetween, formatDay, termEnd } from "./dates";
import { InvalidCoverageError, InvalidDateError, PendingPaymentError, PolicyNotActiveError, PolicyNotCancelledError, SameDateError } from "./errors";
import { proRata } from "./money";
import { GL_LIMITS, glLimitOf, type GlLimit, rate, RATING, RATING_VERSION, SHORT_RATE } from "./rating";
import type { CancellationBasis, CancellationRule, Coverage, CoverageCode, Cents, IsoDate, LedgerEntry, NewCoverage, Payment, Plan, PlannedEntry, PolicyState, Refund, StatementRow } from "./types";

const sum = (entries: { amountCents: Cents }[]) => entries.reduce((total, e) => total + e.amountCents, 0);
const later = (a: IsoDate, b: IsoDate) => (a > b ? a : b);
const earlier = (a: IsoDate, b: IsoDate) => (a < b ? a : b);

/** Credit minus refunds already on their way back, so money is never refunded twice. */
function refundable(balanceCents: Cents, refunds: Pick<Refund, "amountCents" | "status">[]): Cents {
  const pending = sum(refunds.filter((r) => r.status === "pending"));
  return Math.max(0, -balanceCents - pending);
}

function newCoverage(code: CoverageCode, annualPremiumCents: Cents, effectiveDate: IsoDate, endDate: IsoDate, limitLabel: string = RATING[code].limitLabel): NewCoverage {
  return {
    ref: `new:${code}`,
    code,
    limitLabel,
    annualPremiumCents,
    ratingVersion: RATING_VERSION,
    effectiveDate,
    endDate,
  };
}

/** The same coverage row cut short to end on `to`: its premium, limits and rating version kept. */
function endingOn(coverage: Coverage, to: IsoDate): NewCoverage {
  return { ...newCoverage(coverage.code, coverage.annualPremiumCents, coverage.effectiveDate, to, coverage.limitLabel), ratingVersion: coverage.ratingVersion };
}

function requireActive(s: PolicyState) {
  if (s.policy.status !== "active") throw new PolicyNotActiveError("This policy is cancelled; it can no longer change.");
}

/** On or after the term start and before the term end. */
function requireInTerm(s: PolicyState, date: IsoDate) {
  const { termStart, termEnd } = s.policy;
  daysBetween(termStart, date); // throws InvalidDateError on a malformed date
  if (date < termStart || date >= termEnd) {
    throw new InvalidDateError(`${formatDay(date)} is outside the term (${formatDay(termStart)} to ${formatDay(termEnd)}).`);
  }
}

/** A coverage row has exactly one charge (a partial unique index enforces it). */
function chargeOf(s: PolicyState, coverage: Coverage) {
  const line = s.entries.find((e) => e.type === "premium_charge" && e.coverageId === coverage.id);
  if (!line?.calc) throw new Error(`Coverage ${coverage.id} has no charge line with its calc`);
  return { ...line, calc: line.calc };
}

/** The one charge of a coverage row: its pro-rata share of the term. `withLimit` names the limit (after a limit change, rows differ by it). */
function charge(coverage: NewCoverage, termDays: number, withLimit = false): PlannedEntry {
  const { code, annualPremiumCents, effectiveDate: from, endDate: to } = coverage;
  const coveredDays = daysBetween(from, to);
  return {
    type: "premium_charge",
    amountCents: proRata(annualPremiumCents, coveredDays, termDays),
    effectiveDate: from,
    coverageRef: coverage.ref,
    calc: { annualPremiumCents, coveredDays, termDays, from, to },
    description: `${RATING[code].name} premium, ${withLimit ? `${coverage.limitLabel}, ` : ""}${formatDay(from)} to ${formatDay(to)} (${coveredDays} days)`,
  };
}

/** Takes a line back in full with the same calc: a coverage row's one charge, or (reinstating) its return premium. */
function reversalOf(old: ReturnType<typeof chargeOf>, coverageId: string): PlannedEntry {
  return {
    type: "premium_reversal",
    amountCents: -old.amountCents,
    effectiveDate: old.effectiveDate,
    coverageRef: coverageId,
    reversesEntryId: old.id,
    calc: old.calc,
    description: `Reversal of ${old.displayId}: ${old.description}`,
  };
}

/** T1: each coverage rated on the insured's annual revenue (RATING_V2) and charged for the whole term. */
export function planIssue(input: { termStart: IsoDate; includeCyber: boolean; annualRevenueCents: Cents }): Plan & { termEnd: IsoDate; termDays: number } {
  const end = termEnd(input.termStart);
  const termDays = daysBetween(input.termStart, end);
  const codes: CoverageCode[] = input.includeCyber ? ["GL", "CYBER"] : ["GL"];
  const newCoverages = codes.map((code) => newCoverage(code, rate(code, input.annualRevenueCents).annualCents, input.termStart, end));
  const entries = newCoverages.map((c) => charge(c, termDays));
  return { entries, newCoverages, supersedeCoverageIds: [], netCents: sum(entries), termEnd: end, termDays };
}

export function planAddCoverage(s: PolicyState, input: { code: CoverageCode; effectiveDate: IsoDate }): Plan {
  requireActive(s);
  const endsOn = s.coverages.filter((c) => c.code === input.code).map((c) => c.endDate).sort().at(-1); // its last stretch's end
  if (endsOn) {
    const { name } = RATING[input.code];
    throw new InvalidCoverageError(
      endsOn < s.policy.termEnd ? `${name} was removed from ${formatDay(endsOn)}; adding it back in the same term is not supported.` : `${name} is already on this policy.`,
    );
  }
  requireInTerm(s, input.effectiveDate);
  const coverage = newCoverage(input.code, rate(input.code, s.policy.annualRevenueCents).annualCents, input.effectiveDate, s.policy.termEnd);
  const entries = [charge(coverage, s.policy.termDays)];
  return { entries, newCoverages: [coverage], supersedeCoverageIds: [], netCents: sum(entries) };
}

/** Correct the Cyber add-on's effective date: reverse its one charge, replace the row, charge the new dates. */
export function planCorrection(s: PolicyState, input: { coverageId: string; newEffectiveDate: IsoDate }): Plan {
  requireActive(s);
  const coverage = s.coverages.find((c) => c.id === input.coverageId);
  if (!coverage) throw new InvalidCoverageError("That coverage is not live on this policy.");
  if (coverage.code !== "CYBER") {
    throw new InvalidCoverageError("Only the Cyber add-on's effective date can be corrected; General Liability starts on the term start.");
  }
  requireInTerm(s, input.newEffectiveDate);
  if (input.newEffectiveDate === coverage.effectiveDate) {
    throw new SameDateError(`Cyber Liability already starts on ${formatDay(coverage.effectiveDate)}.`);
  }
  if (input.newEffectiveDate >= coverage.endDate) {
    throw new InvalidDateError(`Cyber Liability ends on ${formatDay(coverage.endDate)}, so it must start before that.`); // a removed Cyber ends before the term does
  }

  const reversal = reversalOf(chargeOf(s, coverage), coverage.id);
  const replacement = newCoverage(coverage.code, coverage.annualPremiumCents, input.newEffectiveDate, coverage.endDate);
  const entries = [reversal, charge(replacement, s.policy.termDays)];
  return { entries, newCoverages: [replacement], supersedeCoverageIds: [coverage.id], netCents: sum(entries) };
}

/**
 * General Liability's limits from a date to the end of the stretch that date falls in. That stretch's charge is
 * reversed and re-billed as two rows: its old limit up to the date, the new limit from it (one row when the date is
 * its start). Each row keeps exactly one charge, so cancellation and earned premium work unchanged, and a change
 * dated before a later one leaves the later one in force from its own date.
 */
export function planLimitChange(s: PolicyState, input: { limit: GlLimit; effectiveDate: IsoDate }): Plan {
  requireActive(s);
  const option = GL_LIMITS[input.limit];
  if (!option) throw new InvalidCoverageError("Pick a General Liability limit: $1M/$2M or $2M/$4M.");
  requireInTerm(s, input.effectiveDate);
  const at = input.effectiveDate;
  const coverage = s.coverages.find((c) => c.code === "GL" && c.effectiveDate <= at && at < c.endDate);
  if (!coverage) throw new InvalidCoverageError(`General Liability is not in force on ${formatDay(at)}.`);
  if (coverage.limitLabel === option.limitLabel) throw new InvalidCoverageError(`General Liability already has ${option.limitLabel} on ${formatDay(at)}.`);

  const before = coverage.effectiveDate < at ? [endingOn(coverage, at)] : [];
  const newCoverages = [...before, newCoverage("GL", rate("GL", s.policy.annualRevenueCents, input.limit).annualCents, at, coverage.endDate, option.limitLabel)].map((c) => ({ ...c, ref: `new:GL:${c.effectiveDate}` })); // two GL rows: refs must differ
  const entries = [reversalOf(chargeOf(s, coverage), coverage.id), ...newCoverages.map((c) => charge(c, s.policy.termDays, true))];
  return { entries, newCoverages, supersedeCoverageIds: [coverage.id], netCents: sum(entries) };
}

/**
 * Take the Cyber add-on off from a date. Its one charge is reversed and re-billed for the days it was in force (no row
 * and no charge when the date is on or before its start), so a later cancellation returns nothing more for it and
 * earned premium stays exact. General Liability is the base coverage: removing it is a cancellation.
 */
export function planRemoveCoverage(s: PolicyState, input: { code: CoverageCode; effectiveDate: IsoDate }): Plan {
  requireActive(s);
  if (input.code === "GL") throw new InvalidCoverageError("General Liability is the policy's base coverage: cancel the policy instead.");
  const { name } = RATING[input.code];
  const coverage = s.coverages.find((c) => c.code === input.code);
  if (!coverage) throw new InvalidCoverageError(`${name} is not on this policy.`);
  requireInTerm(s, input.effectiveDate);
  if (input.effectiveDate >= coverage.endDate) throw new InvalidDateError(`${name} already ends on ${formatDay(coverage.endDate)}.`);

  const kept = coverage.effectiveDate < input.effectiveDate ? [endingOn(coverage, input.effectiveDate)] : [];
  const entries = [reversalOf(chargeOf(s, coverage), coverage.id), ...kept.map((c) => charge(c, s.policy.termDays))];
  return { entries, newCoverages: kept, supersedeCoverageIds: [coverage.id], netCents: sum(entries) };
}

/** What a coverage costs a year at today's rates, on the policy's revenue and for the limits it has. */
function annualToday(coverage: Coverage, revenueCents: Cents): Cents {
  return rate(coverage.code, revenueCents, glLimitOf(coverage.limitLabel)).annualCents;
}

/**
 * Renewal: the next 12-month term from this one's end, as a new policy with its own balance. It carries the coverages
 * in force on the last day (a removed Cyber is not renewed; General Liability keeps the limits it ends with), each
 * re-rated at today's rates and charged for the whole new term.
 */
export function planRenewal(s: PolicyState): Plan & { termStart: IsoDate; termEnd: IsoDate; termDays: number } {
  if (s.policy.status !== "active") throw new PolicyNotActiveError("A cancelled policy is not renewed.");
  const start = s.policy.termEnd;
  const end = termEnd(start);
  const termDays = daysBetween(start, end);
  const order: CoverageCode[] = ["GL", "CYBER"];
  const newCoverages = s.coverages
    .filter((c) => c.endDate === s.policy.termEnd)
    .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code))
    .map((c) => newCoverage(c.code, annualToday(c, s.policy.annualRevenueCents), start, end, c.limitLabel));
  const entries = newCoverages.map((c) => charge(c, termDays, c.limitLabel !== RATING[c.code].limitLabel));
  return { entries, newCoverages, supersedeCoverageIds: [], netCents: sum(entries), termStart: start, termEnd: end, termDays };
}

/**
 * Cancellation: pro-rata by default, short-rate when the insured asks (`basis`). Each live coverage returns charged - earned, where
 * earned = proRata(annual, used days, term days), so charged - returned = earned to the cent.
 * The policy is cancelled once this posts, whatever the cancel date.
 */
export function planCancellation(s: PolicyState, input: { cancelDate: IsoDate; basis?: CancellationBasis }): Plan & { refundCents: Cents } {
  requireActive(s);
  const pending = s.payments.find((p) => p.status === "pending");
  if (pending) throw new PendingPaymentError(`Wait for ${pending.displayId} to settle before cancelling.`);
  requireInTerm(s, input.cancelDate);

  const { termDays } = s.policy;
  const entries = s.coverages.map((coverage): PlannedEntry => {
    const { code, annualPremiumCents, effectiveDate: from, endDate } = coverage;
    const chargedCents = chargeOf(s, coverage).amountCents;
    const to = later(from, earlier(input.cancelDate, endDate)); // used days floored at 0
    const coveredDays = daysBetween(from, to);
    const earned = proRata(annualPremiumCents, coveredDays, termDays);
    const { returnedCents, rule } = input.basis === "short_rate" && coveredDays > 0 ? shortRateReturn(chargedCents, earned) : { returnedCents: chargedCents - earned, rule: undefined };
    const unusedFrom = later(input.cancelDate, from);
    const ruleNote = rule === "short_rate" ? `, short-rate ${SHORT_RATE.returnPercent}%` : rule === "minimum_earned" ? `, ${SHORT_RATE.minimumEarnedPercent}% minimum earned` : "";
    return {
      type: "return_premium",
      amountCents: -returnedCents,
      effectiveDate: input.cancelDate,
      coverageRef: coverage.id,
      calc: { annualPremiumCents, coveredDays, termDays, from, to, chargedCents, ...(rule && { rule }) },
      description: `${RATING[code].name} return premium, ${formatDay(unusedFrom)} to ${formatDay(endDate)} (${daysBetween(unusedFrom, endDate)} unused days)${ruleNote}`,
    };
  }).filter((e) => e.amountCents !== 0); // nothing to return: no line (the ledger refuses a zero amount)

  const netCents = sum(entries);
  const refundCents = refundable(sum(s.entries) + netCents, s.refunds);
  return { entries, newCoverages: [], supersedeCoverageIds: [], netCents, refundCents };
}

/**
 * Short-rate, for a coverage already in force: 90% of the pro-rata return comes back, unless that would leave less than
 * the 25% minimum earned premium of its charge, which then caps the return. A coverage cancelled before it started
 * (no used days) is flat: everything comes back, under either basis.
 */
function shortRateReturn(chargedCents: Cents, earnedCents: Cents): { returnedCents: Cents; rule: CancellationRule } {
  const shortRate = proRata(chargedCents - earnedCents, SHORT_RATE.returnPercent, 100);
  const atMost = chargedCents - proRata(chargedCents, SHORT_RATE.minimumEarnedPercent, 100);
  return shortRate <= atMost ? { returnedCents: shortRate, rule: "short_rate" } : { returnedCents: atMost, rule: "minimum_earned" };
}

/**
 * Reinstatement undoes the cancellation by reverse-and-rebill, like every endorsement. Each row the cancellation cut (a
 * row with a return premium) has that return premium reversed (a positive line) and its charge reversed, and comes back
 * as a new row with the same charge for its original dates, read from the charge's calc (the cancellation shortened the
 * row itself). Rows that ended before the cancel date had nothing returned and stay as they are. The net is exactly what
 * the cancellation returned, and the policy is as if it had never been cancelled.
 */
export function planReinstatement(s: PolicyState): Plan {
  if (s.policy.status !== "cancelled") throw new PolicyNotCancelledError("Only a cancelled policy can be reinstated.");
  if (s.refunds.some((r) => r.status === "pending")) throw new PendingPaymentError("Wait for the pending refund to settle before reinstating.");

  const newCoverages: NewCoverage[] = [];
  const supersedeCoverageIds: string[] = [];
  const entries = s.coverages.flatMap((coverage): PlannedEntry[] => {
    const returned = s.entries.find((e) => e.type === "return_premium" && e.coverageId === coverage.id);
    if (!returned?.calc) return [];
    const original = chargeOf(s, coverage);
    const back = newCoverage(coverage.code, coverage.annualPremiumCents, original.calc.from, original.calc.to, coverage.limitLabel);
    newCoverages.push(back);
    supersedeCoverageIds.push(coverage.id);
    const { amountCents, effectiveDate, calc, description } = original;
    const rebill: PlannedEntry = { type: "premium_charge", amountCents, effectiveDate, coverageRef: back.ref, calc, description };
    return [reversalOf({ ...returned, calc: returned.calc }, coverage.id), reversalOf(original, coverage.id), rebill];
  });
  return { entries, newCoverages, supersedeCoverageIds, netCents: sum(entries) };
}

/** Amount due minus payments still pending, so nobody pays twice. Never below 0. */
export function payableNowCents(s: { entries: { amountCents: Cents }[]; payments: Pick<Payment, "amountCents" | "status">[] }): Cents {
  const pending = sum(s.payments.filter((p) => p.status === "pending"));
  return Math.max(0, sum(s.entries) - pending);
}

/** Credit minus refunds still pending: what "Refund credit" may send back. */
export function refundableCreditCents(s: { entries: { amountCents: Cents }[]; refunds: Pick<Refund, "amountCents" | "status">[] }): Cents {
  return refundable(sum(s.entries), s.refunds);
}

/**
 * Split a refund across succeeded payments, largest unrefunded amount first, one slice per payment.
 * A payment's unrefunded amount = its amount - its pending and succeeded refunds (failed ones give it back).
 * A disputed payment Stripe will not refund is skipped: the card issuer already took that money back.
 */
export function planRefundAllocation(s: PolicyState, amountCents: Cents): { paymentId: string; amountCents: Cents }[] {
  const unrefunded = s.payments
    .filter((p) => p.status === "succeeded" && p.refundable !== false)
    .map((p) => ({
      paymentId: p.id,
      amountCents: p.amountCents - sum(s.refunds.filter((r) => r.paymentId === p.id && (r.status === "pending" || r.status === "succeeded"))),
    }))
    .filter((p) => p.amountCents > 0)
    .sort((a, b) => b.amountCents - a.amountCents); // stable: ties keep payment order

  const total = sum(unrefunded);
  if (amountCents > total) throw new Error(`Cannot refund ${amountCents}: only ${total} is refundable from succeeded payments.`);

  const slices: { paymentId: string; amountCents: Cents }[] = [];
  let rest = amountCents;
  for (const p of unrefunded) {
    if (rest === 0) break;
    const take = Math.min(rest, p.amountCents);
    slices.push({ paymentId: p.paymentId, amountCents: take });
    rest -= take;
  }
  return slices;
}

/** Lines in posting order, each with the running balance after it and the line that reversed it, if any. */
export function buildStatement<T extends LedgerEntry>(entries: T[]): (T & StatementRow)[] {
  const reversedBy = new Map(entries.filter((e) => e.reversesEntryId).map((e) => [e.reversesEntryId!, e.displayId]));
  let balanceCents = 0;
  return entries.map((e) => ({ ...e, balanceCents: (balanceCents += e.amountCents), reversedByDisplayId: reversedBy.get(e.id) ?? null }));
}
