# Coverline

Policy administration for one commercial insurance product: a broker issues and changes policies, a policyholder pays and reads where every dollar came from.

## People

**Broker**:
The person who issues and administers policies for customers.
_Avoid_: agent, admin, underwriter

**Customer**:
The insured business a policy covers, such as Acme Robotics Inc. Broker screens may label it "Insured"; it is the same thing.
_Avoid_: account, client, policyholder (for the business)

**Policyholder**:
A person who signs in to see and pay a customer's policies. Each customer has one.
_Avoid_: customer (for the person), user

## Policy

**Policy**:
One contract for one customer over one term. It holds coverages and its own balance.

**Term**:
The 12 months a policy runs: the start date counts, the end date does not.

**Coverage**:
One kind of cover on a policy, General Liability or Cyber Liability, with its own effective date.
_Avoid_: product, line item

**Effective date**:
When something counts in the real world. All money is calculated from it.
_Avoid_: start date (ambiguous), date

**Recorded date**:
When Coverline learned of a change. Always the real moment it was entered; it can be earlier or later than the effective date.
_Avoid_: created date, booking date

**As recorded**:
The statement as it stood right after a transaction was recorded: only the lines posted up to it, with the balance and reversals of that moment. A charge reversed later shows as live.
_Avoid_: as of (ambiguous between effective and recorded), snapshot

**Transaction**:
One recorded change to a policy: new business, add coverage, correction, limit change, coverage removal or cancellation.
_Avoid_: change, event (an event is a message from Stripe)

**Endorsement**:
A mid-term change to a policy's coverage (adding or removing Cyber, correcting its effective date or changing General Liability's limits), and the document sent for it.

**Correction**:
An endorsement that fixes a coverage's effective date that was recorded wrongly. It never edits the old charge; it reverses it and charges again.
_Avoid_: edit, amendment, adjustment

**Limit change**:
An endorsement that changes General Liability's limits from a date: $1M per occurrence / $2M aggregate, or $2M / $4M at 1.5 times the premium. The coverage stretch the date falls in is reversed and re-billed in two stretches: the old limits up to the date, the new ones from it.
_Avoid_: upgrade, increased limits endorsement

**Stretch**:
One coverage row of a coverage that a limit change split by date. General Liability can have several, each with its own limits and its own charge.

**Coverage removal**:
An endorsement that takes the Cyber add-on off from a date. Its charge is reversed and re-billed for the days it was in force (all of it comes back when the date is on or before its start). General Liability cannot be removed: that is a cancellation.
_Avoid_: partial cancellation, deletion

**Replaced coverage**:
A coverage row that a correction, a limit change or a coverage removal superseded. It stays visible next to the coverage that replaced it.
_Avoid_: deleted, old coverage

**Renewal**:
The next term as a new policy for the same customer, linked to the one it renews (each keeps its own balance). It carries the coverages and limits in force on the last day, re-rated at today's rates for the new term's days. A policy is renewed once, and only while active.
_Avoid_: extension, rollover

**Cancellation**:
Ends a policy on a cancel effective date. The policy is cancelled as soon as the cancellation is recorded, even if the effective date is later.
_Avoid_: termination, void

**Flat cancellation**:
A cancellation effective on the term start: the whole premium is returned.

**Short-rate cancellation**:
A cancellation the insured asked for: each coverage already in force returns 90% of its pro-rata return premium, so the insurer keeps 10% of the unused premium. A cancellation by the insurer or broker is pro-rata.
_Avoid_: penalty cancellation

**Minimum earned premium**:
The share of a coverage's charge that stays earned once it has started, whatever the cancel date: 25%. It applies only to short-rate cancellations.

**Reinstatement**:
Undoes a cancellation, effective on its cancel date, as if it never happened: each coverage it ended has its return premium and charge reversed and comes back for its original dates with the same charge. The policy is active again and what was refunded is due again.
_Avoid_: reactivation, un-cancel

## Money

**Annual premium**:
The price of a coverage for a full term, fixed when the coverage is created. Rated on the policy's annual revenue.

**Annual revenue**:
The insured's yearly revenue, entered by the broker at issue and stored on the policy: what the rating table rates on. A renewal keeps it.
_Avoid_: exposure (in the UI), sales

**Rating worksheet**:
How an annual premium was rated: revenue ÷ $1,000 × the coverage's rate × the limit factor, or the coverage's minimum premium if that is higher.

**Minimum premium**:
The lowest annual premium a coverage is sold for, whatever the revenue: $1,000.00 for General Liability, $750.00 for Cyber Liability. Not the same as the minimum earned premium.

**Covered days**:
The days a coverage is in force: its effective date counts, its end date does not.

**Pro-rata**:
Annual premium × covered days ÷ days in the term, rounded once to the cent.

**Charge**:
What one coverage costs for its covered days. A coverage has exactly one.
_Avoid_: invoice, bill

**Reversal**:
A line that cancels out an earlier charge exactly, so the charge stays visible but no longer counts.
_Avoid_: void, delete, credit note

**Return premium**:
Premium given back for a coverage's unused days when a policy is cancelled.
_Avoid_: refund (a refund is money sent back)

**Policy premium**:
The sum of a policy's charges, reversals and return premiums: the full-term price while active, the earned premium once cancelled.
_Avoid_: written premium, earned premium to date

**Earned premium**:
The premium for days actually covered, as of a date. On a cancelled policy, or once its term is over, it equals the policy premium.

**Unearned premium**:
The policy premium less the earned premium, as of a date: cover still to give, and exactly what a pro-rata cancellation on that date would return.

**Journal**:
The ledger read as double-entry accounting: each line is one entry between Premium receivable and either Cash at Stripe or Unearned premium, plus the premium earned by a date. Derived from the lines, never stored.

**Trial balance**:
Each journal account's net as of a date, on its debit or credit side. Debits always equal credits.

**Commission**:
The broker's pay: 15% of the premium each transaction writes, rounded half up to the cent on its size. A transaction that lowers the premium gives a negative commission, a chargeback, so a charge and its reversal net to zero commission.
_Avoid_: fee, brokerage

**Chargeback**:
Commission given back because premium went back: a return premium, a removal, or a correction that lowers the premium.

**Balance**:
What the customer owes on one policy: positive is amount due, negative is credit. A balance belongs to a policy, never to a customer.
_Avoid_: account balance

**Amount due**:
A positive balance.

**Payable now**:
Amount due minus payments still pending, so nobody pays twice.

**Credit**:
A negative balance: money the customer has paid beyond what they owe, including an overpayment.
_Avoid_: credit on the account

**Refundable credit**:
Credit minus refunds still pending, so nothing is refunded twice.

**Payment**:
Money the customer sends for one policy. It counts in the balance only once it has succeeded.

**Pending**:
Started but not settled. A pending payment or refund never counts in the balance.

**Refund**:
Money sent back to the customer from one succeeded payment. A refund that succeeded can still fail later.
_Avoid_: return premium (that is premium given back, not money sent)

**Refund reversal**:
A line that undoes a refund that failed after it had succeeded, putting the credit back.

**Dispute**:
A cardholder asking their bank to take back a card payment (a chargeback). When Stripe withdraws the money, a dispute line puts the amount back on the policy: the customer owes it again.
_Avoid_: chargeback (the commission report uses it for commission returned on cancellation)

**Dispute reversal**:
A line that undoes a dispute line when the dispute is won and Stripe reinstates the money: the payment counts again.

**Inquiry**:
A card issuer asking about a payment before it becomes a dispute. No money moves and nothing posts; Stripe's statuses start with `warning_`.

**Statement**:
Every money line of one policy in the order it was recorded, with a running balance.
_Avoid_: invoice, ledger (internal word)

**Trace**:
The explanation behind one statement line: its formula, the transaction that caused it and the payment or refund behind it.

**Reconciliation**:
Checking every payment and refund against Stripe: status, amount, and the statement lines that status should have posted. A row Stripe moved on without telling us (a missed webhook) is repaired by applying Stripe's state the webhook's way.
_Avoid_: sync

**Certificate of insurance**:
Proof of coverage for a third party (a customer, a landlord): the policy's coverage, limits and dates as they stood when it was issued, numbered `COI-000001`. It moves no money and is not a transaction. Its link shows the holder whether the policy still matches it.
_Avoid_: COI in the policyholder's screens (say "certificate"), proof of insurance as a document name

**Certificate holder**:
The party a certificate is made for, who may open its link to check it.

**Additional insured**:
A certificate holder that the policy's General Liability also protects, where a written contract with them requires it.

**Change request**:
A policyholder's request, in their own words, for a change to their policy, numbered `CR-000001`. It is open until the broker makes the change (done, linked to the transaction when it went through Email to action) or declines it with a note the policyholder reads. It moves no money; the change it leads to is a normal transaction.
_Avoid_: ticket, endorsement request
