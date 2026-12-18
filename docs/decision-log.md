# Decision log

Newest at the top. Times are local (WIB, UTC+7). Entries marked "planning" were made on 2026-12-17 while writing the spec, before the 48-hour trial window started; their exact times were not recorded.

## 2026-12-18 15:20 · A demo book beside the scenario policy, added without a reset
The policy list and the four reports looked empty with one customer, so the seed adds six more, each policy left in a different state: limits raised with an amount due, an unpaid minimum premium, paid in full, cancelled short-rate and refunded, a correction credit waiting for "Refund credit", and a disputed card payment waiting for an answer.
- **Through the broker's own services**, each amount confirmed from its own preview, so every number comes from the engine; real Stripe test payments, no email (the Mailtrap free plan).
- **The seed skips what is already there**: the demo users, Acme's scenario policy, and each book customer whose email is taken. The same command fills an empty dev database and tops up production, which keeps its history (and its integration log, the submission evidence); `db:reset` still never runs there. It does not resume a customer whose steps failed midway (Stripe calls cannot share one transaction): that customer stays as it stopped, and the broker finishes it by hand.
- **Fictional names, `.test` emails.** Revenues from $300,000 (the minimum premium applies) to $10,000,000; terms start Jan 1 to Feb 1, 2027, bound ahead like the scenario policy.

## 2026-12-18 14:55 · Card disputes: a succeeded payment can still be taken back
A succeeded card payment was treated as final; a chargeback is the one way it is not. So:
- **Two new line types, named after Stripe's reporting categories.** `dispute` (+amount: the customer owes it again) when Stripe withdraws the funds; `dispute_reversal` (the mirror) when a won dispute's funds are reinstated. "Chargeback" already means commission returned on cancellation in the commission report, so the ledger avoids it.
- **Posted from the money, not the status.** Each `charge.dispute.*` event retrieves the Dispute and posts what its `balance_transactions` say moved (withdrawals and reinstatements, fees excluded). Statuses keep growing (`prevented`, `appeal_*`); the balance transactions do not lie. An inquiry withdraws nothing, posts nothing, and only shows its status. Any order of events converges, and a missed webhook is found and repaired by reconciliation, which now lists every dispute Stripe holds on Coverline's payments.
- **The dispute fee is not on the statement.** Stripe charges the business $15.00 per dispute; it is not the customer's money, so it is not a line. Coverline's Cash at Stripe in the journal is the customer side only.
- **Stored on the payment, one per payment.** Stripe's dispute ID, status, reason and `is_charge_refundable` sit on the payment row; a second dispute on the same payment is an `error` in the integration log for a person, not a guess. Refund allocation skips a payment Stripe will no longer refund.
- **The broker answers through Stripe.** "Submit evidence" sends the broker's text as `uncategorized_text` with `submit: true`; "Accept dispute" closes it as lost. Both apply Stripe's answer at once. In the sandbox, `winning_evidence` and `losing_evidence` pick the outcome.
- **A demo scenario shows it** without typing card numbers: the Cyber payment uses `pm_card_createDispute`, and the scenario applies the dispute Stripe opens at once (the webhooks then find it applied).
- **Migration 0009 compares the new enum values as text.** drizzle-kit runs every pending migration in one transaction, and Postgres refuses a new enum value before that transaction commits; the unique index is a plain `(payment_id, type)` because only payment and dispute lines carry a payment.

## 2026-12-18 14:35 · Rating worksheet: premiums rated on annual revenue (RATING_V2)
The flat price table was the most obvious simplification left. Commercial General Liability is commonly rated on an exposure base such as revenue, so:
- **One exposure, revenue, stored on the policy.** The broker enters it in whole dollars at issue (up to $1,000,000,000); Add coverage, Change limits and renewal rate on the same figure. No premium audit yet: the revenue is taken as entered.
- **Annual premium = max(minimum, revenue ÷ $1,000 × rate × limit factor)**, rounded half up in integer cents through the same `proRata`. GL $1.46 and Cyber $0.73 per $1,000, minimums $1,000.00 and $750.00, $2M/$4M at 150%.
- **Rates chosen so nothing already posted moves.** At Acme's $2,500,000 the table gives the old $3,650.00 / $1,825.00 / $5,475.00, so every golden number and every coverage row priced with `RATING_V1` stays right. Migration 0008 gives existing policies that revenue, then drops the default so new policies must state theirs.
- **Shown where the money is explained.** The new-policy form shows the worksheet line per coverage as the broker types, the declarations PDF has a "How the annual premium is rated" section, and the trace drawer adds a "Rated on revenue" fact to each premium charge (left out when today's table would not give the premium on the row, so an older rating is never misexplained).

## 2026-12-18 14:20 · Journal: double entry derived from the ledger
The README listed full double entry as a next step. It is now a page, derived rather than stored:
- **One posting rule, by sign.** A positive line debits Premium receivable, a negative one credits it; the other side is Cash at Stripe for payments, refunds and refund reversals, and Unearned premium for every premium line. A reinstatement's positive reversal of a return premium falls out of the same rule. Each policy's premium earned by the date (the earned premium report's figure) moves Unearned to Earned.
- **Derived, not stored.** The ledger stays the single source; a stored journal could drift from it. The trial balance balances by construction, and each account ties out with a screen the app already has: receivable with the policy balances, earned and unearned with the earned premium report, cash with Stripe through reconciliation.
- **Every line posted so far, earning as of the date.** Lines are not filtered by date: they are recorded in 2026 for 2027 terms, so an "as recorded on" cut would show nothing useful in the demo.
- **Reports in one place.** Seven header links did not fit, so the earned premium report, journal, commissions and reconciliation share a "Reports" link and a tab strip (a route group: their URLs are unchanged).

## 2026-12-18 14:15 · Short-rate cancellation when the insured asks
Cancellation was pro-rata only. The user chose the rule: 90% of the pro-rata return comes back, with a 25% minimum earned premium. The rest is ours:
- **Who asked decides the basis.** The broker picks it in the cancel dialog: the insurer or broker = pro-rata (the default, so every golden number and the reviewer path are unchanged), the insured = short-rate. It travels in the transaction's input and in each return premium's `calc.rule`, so the trace, the notice PDF and the reports explain the line from the line itself.
- **Per coverage, on its own charge.** The minimum earned premium is 25% of each coverage row's charge, not of the annual premium or of the whole policy: a row added mid-term was only charged for its days, and a policy-level minimum would need a rule to split it across lines.
- **Nothing used, nothing kept.** A coverage with no used days (flat, or not started by the cancel date) returns everything under either basis.
- **Earned on the cancel date.** The earned premium report earns pro-rata up to the cancel date, then also what short-rate kept, so earned equals the policy premium after it. Reinstatement reverses the return premium as posted, so it gives the kept amount back; the commission chargeback is 15% of the smaller return.
- **A flat rule, not a table.** A state's short-rate table by days in force would only change `shortRateReturn` in the engine.

## 2026-12-18 06:46 · Earned premium report opens inside the book
The report opened on today. Every demo term starts on Jan 1, 2027 or later, so today (December 2026) showed $0.00 earned on every policy, which reads as broken. Now it opens on today only while today is inside the book (first term start to last term end). Before every term it opens half-way through the first one (the first quarter start 6 months in: Jul 1, 2027 for the demo, the golden cancel date), and after every term on the last term's end, when everything is earned. A line says why it did not open on today, the start of each quarter is one click away, and "Today" still shows today. The engine still gets the date as an argument; only the page picks it.

## 2026-12-18 06:31 · Commission report at 15% per transaction
The broker is paid commission and the spec had no report for it. The user chose the rate (15%); the rest is ours:
- **One rate for the book, in the domain** (`COMMISSION_RATE`, 1500 basis points), like `RATING_V1`. Per-carrier or per-policy rates would be copied onto the policy at issue, the way the annual premium is copied onto the coverage.
- **On the premium each transaction wrote, not on what was collected.** Each row is one transaction: the sum of its charges, reversals and return premiums, and 15% of it. A negative row is a chargeback, so a cancellation takes back the commission on the premium it returns and a reinstatement pays it again. Commission on collected premium (direct bill) would need payments matched to transactions; out of scope.
- **Rounded per transaction, half up on the size, sign put back after,** so a reversal takes back exactly what its charge paid and a flat cancellation nets to zero commission. The book total is the sum of the rows; it can differ from 15% of the total premium by under a cent per transaction.
- **No period filter yet.** Every transaction in the book, in policy and transaction order; a recorded-month filter is the next step if commission is paid monthly.

## 2026-12-18 06:23 · Change requests from the policyholder
Policyholders could only pay and read; any change went to the broker by email. Now they write it on their policy page. The spec had no request flow, so these choices are ours:
- **Free text, not a form.** The customer doesn't know our action names or which dates are allowed, and Email to action already reads free text. A request is not an action: it moves no money and posts nothing.
- **Closing it is the broker's job, and Email to action does it for them.** The request's words go into the note and its ID onto the AI suggestion. Confirming the transaction closes the request as done and links it, in the same call that marks the suggestion accepted. A change made from a plain dialog, or a request that needs nothing posted, is closed by hand with Mark done.
- **Declining needs a note,** because the policyholder reads it. Done can have one.
- **Open requests show on the broker's home page and the policy page,** oldest first. There is no email to the broker: the Mailtrap free plan sends 50 emails a month and keeps 10, and those are for the policyholder's documents.

## 2026-12-18 06:12 · Reinstatement undoes a cancellation by reverse-and-rebill
A customer who cancelled comes back. The spec had no changes after cancellation, so these choices are ours:
- **An undo, as if never cancelled.** Each coverage row the cancellation cut (a row with a return premium) has its return premium reversed, its charge reversed, and comes back as a new row for its original dates (read from its charge's `calc`, because the cancellation shortened the row) with the same charge. The old rows are replaced coverages. The net is exactly what the cancellation returned. A row that ended before the cancel date had nothing returned and stays as it is. Corrections, limit changes, removal, renewal and a second cancellation then work unchanged. Golden case: the debrief scenario cancelled Jul 1 and refunded, then reinstated, posts +$1,840.00, −$3,650.00, +$3,650.00, +$920.00, −$1,530.00, +$1,530.00, net +$2,760.00 due; a cancellation on Oct 1 afterwards returns GL −$920.00 and Cyber −$460.00.
- **A positive reversal.** Reversing a return premium gives a positive `premium_reversal`. CLAUDE.md rule 6 listed reversals as negative because they had only ever reversed charges; a reversal is the mirror of its line, and the ledger already allows it (one reversal per line, no sign check). The other way, charging only the remaining days on new rows, keeps the usual signs but leaves the old rows live with a return premium on them, so every later endorsement and a second cancellation would need special cases.
- **Any time while cancelled, no lapse, no fee.** The demo dates are in the future, so there is no reinstatement window. A reinstatement with a lapse in coverage is out of scope.
- **Not while a refund is pending.** The refund's line is not posted yet, so the amount due would jump when it settles. A failed refund is fine: its reversal already put the credit back, and reinstating uses it up.
- **Effective on the cancel date**, with the endorsement PDF and the email "Your policy was reinstated". The refund is not reversed in Stripe: the customer got that money, so it is due again and paid with the normal Pay buttons.

## 2026-12-18 05:45 · Renewal: the next term as a new, linked policy
The spec listed renewals as out of scope; brokers renew every year, so these choices are ours:
- **A new policy, not a longer one.** Every term is 12 months (money rule 3), so the next term is its own policy (`CVL-2028-…`) with `renewal_of_policy_id` pointing back. Its T1 is a `renewal` transaction; its balance, payments, statement and declarations are its own. One combined balance across policies stays out of scope.
- **What carries over:** the coverages in force on the last day of the term (a row whose end is the term end), with their limits, re-rated at today's `RATING_V1` rates for the new term's real days. Cyber removed mid-term is not renewed; a $2M/$4M limit is. Golden case: CVL-2027-000001 (GL + Cyber) renews as Jan 1, 2028 to Jan 1, 2029, 366 of 366 days: GL +$3,650.00, Cyber +$1,825.00, net +$5,475.00; with GL at $2M/$4M, GL is +$5,475.00 and the net +$7,300.00.
- **Once, while active, any time in the term.** A cancelled policy is not renewed; a second renewal is refused and names the policy it became (also a unique index). The demo dates are in the future, so there is no renewal window: the broker can renew at any time.
- **Changes after renewing stay on the expiring policy.** A later endorsement or cancellation of the old term does not flow into the renewal; the broker changes the renewal itself. The renewal's declarations are emailed like a new policy's (subject "Your policy was renewed as …").

## 2026-12-18 05:28 · Remove the Cyber add-on mid-term, by reverse-and-rebill
A startup that stops holding customer data drops Cyber. The spec only cancels whole policies, so these choices are ours:
- **Reverse and re-bill, not a return premium on the row.** Cyber's one charge is reversed and the row comes back as start → removal date with its own pro-rata charge (no row at all when the date is on or before its start). A coverage row keeps exactly one charge, and `planCancellation` already returns nothing for a row that ended before the cancel date, so a later cancellation and the earned premium report need no change. Golden case: Cyber from Mar 1 removed Jul 1 posts −$1,530.00 and +$610.00, net −$920.00, the same as Cyber's return in "cancel Jul 1", and a cancellation on Jul 1 afterwards still refunds $2,760.00 in total.
- **Cyber only.** General Liability is the base coverage; removing it is a cancellation, and the engine says so.
- **The credit waits for Refund credit**, like a correction's: removal is an endorsement, not a cancellation, so it starts no Stripe refund.
- **After a removal**, Cyber's start can still be corrected, but only to a date before its new end; adding it back in the same term is refused unless it was removed before it started. Email to action (AI) suggests removals since 05:51.

## 2026-12-18 05:19 · Demo scenarios: a fresh policy in any golden state, in one click
"New scenario policy" became a **Demo scenarios** menu on the broker home, so a reviewer can open every interesting state without doing the steps first: paid in full; Cyber corrected to Feb 22 ($35.00 due); Cyber corrected to Mar 8 ($35.00 credit, ready for Refund credit); GL raised to $2M/$4M from Jul 1 ($920.00 due); cancelled Jul 1 and $2,760.00 refunded. Each one is the paid scenario plus at most one more real action with the golden `expectedNetCents`, so the engine computes every number and a real Stripe test refund backs the cancelled one. No email is sent (Mailtrap's free plan has 50 a month). The seed still makes "paid in full". The Email to action box now names the three actions the AI can fill in, because "Suggest action" read as if it could do anything.

## 2026-12-18 05:16 · The statement as recorded after any transaction
Effective dates and recorded dates are kept apart everywhere, so the broker can now see the statement as it stood right after any earlier transaction: the question an auditor or a disputing customer asks ("what did you bill us before the correction?").
- **Cut by ledger seq, at the transaction's own last line** (its charges, reversals and return premiums, posted in its own DB transaction). Payments recorded before it are in; anything recorded after it, including the refund a cancellation starts, is out. Never by a date: lines are ordered by `seq`.
- **Recomputed for that moment.** Running balance and "reversed by" come from the lines in the cut only, so a charge a later correction reverses shows as live. The trace drawer reads the same cut.
- **Transactions, not a free date picker.** Every demo line is recorded within minutes, so a calendar would show the same statement for every day; the transactions are the moments that matter. Broker only, on screen; the policyholder's statement and its PDF stay as of now.

## 2026-12-18 05:08 · Change General Liability's limits mid-term, by reverse-and-rebill
A customer's new contract often asks for higher limits partway through the year. The spec has no limit options, so these choices are ours:
- **Two options, GL only.** $1M per occurrence / $2M aggregate at $3,650.00 a year (`RATING_V1`), and $2M / $4M at $5,475.00, 1.5 times, an assumed increased-limits factor. Cyber keeps its one limit.
- **Reverse and re-bill, the same as a correction.** A coverage row keeps exactly one charge, so the change supersedes the General Liability row in force on the date, reverses its whole charge and adds two rows: the old limits from the row's start to the date (left out when the date is the row's start) and the new limits from the date to the row's end. Each new charge is `proRata(annual, days, termDays)` with its own `calc`, so the trace drawer and the statement explain it like any other line. Golden case: Jul 1, 2027 on the scenario policy posts −$3,650.00, +$1,810.00 (181 days), +$2,760.00 (184 days), net +$920.00.
- **Out of sequence.** A change dated before an earlier one only re-bills the stretch it falls in, so the later change keeps its date and limits. The new limits run to the end of that stretch, not to the term end.
- **Cancellation needs nothing new.** It already works per coverage row, so each stretch returns its own unused days and earned premium stays exact.
- **Same rules as other endorsements:** active policies only, a date inside the term, different from the limits already in force on that date, preview then confirm with the previewed net, an endorsement PDF emailed. Email to action (AI) suggests limit changes since 05:51.

## 2026-12-18 04:53 · Certificates of insurance, with a public link that checks them
Startups need proof of coverage to sign with customers and landlords, so the policyholder (or the broker for them) can make a certificate of insurance. It goes past the spec, so these choices are ours:
- **Not a transaction, not a document.** It changes nothing on the policy and moves no money, so it has no preview step, no ledger lines, no timeline entry and no email (Mailtrap's free plan allows 50 a month). It has its own table, `certificates`, numbered `COI-000001`. Like every document, the PDF is rendered once and stored; downloads serve those bytes.
- **What it shows.** Every coverage row that is not replaced and was in force for at least a day, with limits and dates as they stand now; the certificate holder; an optional purpose; and, if ticked, additional insured on General Liability "where a written contract requires it" (a blanket additional insured provision, which this demo product is assumed to include). Our own wording says it is for information only and changes nothing.
- **A link that checks it.** The PDF carries `/verify/<certificate id>`. The page is public on purpose (the holder has no account), not indexed, and shows the certificate beside the policy as it is now: "Matches the policy", "Coverage changed since this certificate was issued" (both tables), "Policy cancelled" with the cancel date, or "Policy expired" from the term end. The id is a random UUID, so the link cannot be guessed, and it shows only what the certificate itself shows. A fake or out-of-date certificate is a real problem for the people who receive them; this answers it without a phone call.
- **Only active policies** get new certificates. A cancelled one keeps its old certificates, and their links say it is cancelled.

## 2026-12-18 04:23 · A pending bank payment updates the page by itself; the statement can be downloaded as a PDF; a refused cancel says why
- **Auto-refresh while pending.** While a payment is in progress, the policyholder's Amount due box re-renders the page from the server every 5 seconds (`router.refresh()`, so scroll and form state stay), and stops once nothing is pending. A bank payment's success or failure arrives by webhook, so the policyholder no longer has to reload to see it. Polling, not a push channel: it needs no new service and only runs while something is pending.
- **Statement PDF, rendered on request.** "Download statement (PDF)" (policyholder page, and the broker's Statement tab) renders the statement as of that moment: every line in the policyholder's words with its formula, signed amount and running balance, the replaced charge struck through, the closing Amount due / Credit / Paid up, and any payment still in progress (not on the ledger until it clears). It is not stored in `documents`: those are the documents a transaction produced, sent once and never re-rendered, while a statement is a point-in-time view whose date is on it ("statement as of …"). Same access rule as documents: the broker, or the policyholder who owns the policy; anyone else gets 404.
- **A refused cancel says why.** Found on the real sandbox: once a bank debit has gone to the bank (the insufficient-funds test account), Stripe answers the cancel with a 400, "You cannot cancel this PaymentIntent because the debit is being processed." The broker saw "Stripe did not cancel it… Try again", but trying again cannot help. Now a refusal (Stripe answered 400) says "Stripe refused to cancel PAY-…: <Stripe's reason> It stays pending until the bank answers"; only no answer still says "Try again". The payment stays pending for its webhook (this one failed about 17 minutes later). The cancel button moved into the payments table's "Stripe said" column, where its refusal shows, so the table fits its card.

## 2026-12-18 04:08 · OpenRouter calls are in the integration log; an error after commit never says "nothing was saved"
- **OpenRouter in the integration log.** SPEC asks for every Stripe, Mailtrap and OpenRouter call as an outbound `integration_events` row. Every model call (Email to action, Explain my bill) now writes one: `POST /api/v1/chat/completions`, external ID `ai:<ai_suggestions id>` (that row keeps the full input and reply), payload kind, model, status and latency. A call that brought back nothing usable is `error` with its cause ("The operation was aborted due to timeout", or "The reply did not match the schema"). Checked with a real call on dev: the free model timed out at 10 s and the row says so.
- **After commit.** Once the transaction commits, the change is saved whatever happens next. Before, an unexpected error while sending its email or its refunds reached the broker as "Something went wrong and nothing was saved", left the email `queued` (Resend only takes `failed`), and skipped the remaining refunds and the email. Now `sendQueuedEmail` never throws: an unexpected error marks the email `failed` with the message, so Resend works. `sendRefunds` never throws: when Stripe answered but applying the answer failed (e.g. its amount is not ours), the refund stays `pending` with the reason, for "Retry refund" (same key, so the same Stripe refund) or its webhook, and the other refunds and the email still go out. Both are logged with `console.error`.

## 2026-12-18 04:02 · Copy payment link returns the policyholder to the policy after sign-in; the timeline links each transaction's PDF
- **Copy payment link** copies `<this site>/account/policies/<id>`, the policyholder's own policy page (amount due, Pay buttons, statement, documents), as SPEC asks. It is always on the broker's action bar: with nothing due, the page is still the policyholder's statement. If the browser refuses the clipboard, the URL is shown to copy by hand.
- **Sign-in returns to the page.** The proxy sends a signed-out visitor to `/login?next=<path>`, and sign-in goes back there only if the path is inside the user's own area (`/account…` for a policyholder, `/broker…` for a broker), with no `..` or backslash; otherwise home. So `next` cannot redirect off the site or across roles (unit-tested), and the proxy still checks the role on the page itself.
- **Timeline document link.** Each transaction row links the PDF it produced (one per transaction: declarations, endorsement or cancellation notice), the same stored bytes the Documents tab serves.

## 2026-12-18 03:54 · A correction of a coverage that was just replaced asks to preview again; a whole statement line opens its trace
- **Stale Confirm.** Two brokers (or one stale dialog) correcting the same Cyber coverage: the first commits and replaces the coverage. The second waited on the policy lock; its dialog still names the replaced coverage, which the engine sees only as "not live" (`InvalidCoverageError`, "That coverage is not live on this policy"), a confusing message for what is really a changed policy. Preview and Confirm now check first, under the lock for Confirm: a coverage of this policy that a correction already replaced is `PolicyChangedError`, "Policy changed, preview again." A coverage id that was never on the policy still gets `InvalidCoverageError`.
- **Trace.** Clicking anywhere on a statement line (the amount included) opens its trace, for the broker and the policyholder. The trace button stretches over its row, so it stays the one keyboard and screen-reader control.

## 2026-12-18 03:49 · The card return page asks Stripe itself; the policyholder statement shows the running balance and the replaced charge
- **Return page.** Before, `/account/payments/return` only waited for the webhook (refreshing every 3 s), so a late or missing webhook left a paid Checkout "confirming" for ever. Now, while the payment is `open`, the page retrieves the Checkout Session and its PaymentIntent from Stripe and applies them with the webhook's own functions, the same path the bank confirm and "Repair from Stripe" use. The webhook that follows is `already_applied`. Only the owner's payment is read (ownership is checked first). Each payment gets one outbound row, `GET return page` / `return:<payment id>`, so a refreshing page raises the delivery count instead of adding rows. If Stripe does not answer, the row says so, nothing changes, and the webhook still settles it. Rendering a page that writes is a deliberate exception to "Server Actions for user actions": it is a read of Stripe's state applied idempotently, not a user's decision.
- **Policyholder statement.** SPEC asks for "every line with a running balance" and the original charge "marked replaced". The page now has a Balance column and a closing "Amount due / Credit / Paid up" line, and a charge that a correction replaced is struck through with "Replaced by the correction below". No line IDs, as everywhere on the policyholder side.

## 2026-12-18 03:41 · Stripe reconciliation: on demand, our rows against Stripe, repaired the webhook's way
The broker page "Reconciliation" checks every `payments` and `refunds` row against Stripe. For each row it compares the status (in our words, using the same mapping the webhook uses), the amount, and the ledger lines that status should have posted: a succeeded payment means −amount, a succeeded refund +amount, a refund that failed after it succeeded nets to 0 with its `refund_reversal`, anything else 0. The totals compare what Stripe collected and refunded with the payment and refund lines on the ledger.
- **Scope is our rows.** Dev and production share one Stripe sandbox, so a Stripe object with no row here is another environment's, not a leak; it is not listed.
- **On demand, not on page load.** It costs one Stripe read per row; the broker clicks Run. Each run is one outbound `GET reconciliation` row in the integration log, with the totals and the Stripe IDs it read.
- **Repair = the missed webhook, applied late.** "Repair from Stripe" retrieves the object fresh, outside any transaction, then calls the same `applyCheckoutSession` / `applyPaymentIntent` / `applyRefund` the webhook uses: policy row lock, compare-and-set, the ledger line if due. A second click is `already_applied`. It is offered only when Stripe's state is a move our state machine allows (forward for payments; `succeeded → failed` for refunds) and the amounts agree.
- **Not repairable, shown only:** an amount that differs from Stripe's (the apply function refuses it; a person has to look), an object Stripe cannot find, and a refund Stripe never received (no `re_` ID: Retry refund resends it, or it was refused and posted nothing).
- A scheduled run and matching Stripe balance transactions to payouts are next steps, not built.

## 2026-12-18 03:41 · Earned premium report: earned as of the start of a day, unearned = what a cancellation then would return
The broker page "Earned premium" shows, for every policy and the whole book, the policy premium (charges, reversals and return premiums on the ledger), what of it is earned as of a date, and the rest, unearned. Earned uses the same pro-rata formula over the days each live coverage has run up to the as-of date; the date counts like a cancel date (the start of that day), so a coverage has earned nothing on its effective date. A cancelled coverage stops earning where its return premium's used days stop, and a replaced coverage (corrected) nets to 0 and earns nothing. So unearned as of D equals the return premium a cancellation on D would compute; a property test checks this on every day of a 365- and a 366-day term. Once a policy is cancelled, or its term is over, earned equals the policy premium. The page defaults to today (UTC), taken at the page edge; the domain function is always given its date. It loads each policy's state once (fine for a few hundred policies; a summary query after that).

## 2026-12-18 02:35 · A refund Stripe refuses fails; only a refund Stripe never answered waits for Retry
Before, any error from `POST /v1/refunds` kept the refund `pending` for "Retry refund". A refusal (e.g. the charge was already refunded in the dashboard) would never succeed, and while it stayed pending it held the credit back from "Refund credit". Now a refusal (stripe-node `StripeInvalidRequestError` for 400/404, `StripeCardError` for 402) marks the refund `failed` with Stripe's message and posts nothing, so the credit is refundable again with a new refund and a new key. No answer, a 5xx, a rate limit or an auth error still keeps it pending for Retry with the same key. I checked live in the sandbox: an over-large refund comes back as `StripeInvalidRequestError`, status 400. The broker's button says "Stripe refused RFD-…".

## 2026-12-18 02:28 · Review fixes: Replay, Stripe links, the reason field, the policyholder history
From the rubric review (#21).
- **Replay.** A replayed event that was already handled now says "Duplicate ignored: already handled, nothing changed." The handler adds `duplicate: true` only on a repeat delivery.
- **Stripe links.** Stripe IDs link to `https://dashboard.stripe.com/test/{payments|refunds|customers}/<id>`. Stripe redirects that URL to the signed-in sandbox; I checked it on 2026-12-18 with a real `pi_`, `re_` and `cus_`. A card payment shows no link until Checkout creates its PaymentIntent.
- **The reason field.** The reason is required before Preview and Confirm (native validation). Editing only the reason keeps the preview, because it does not change money; any other field still drops it.
- **Date pickers.** They stop at the day before the term end, which is not covered.
- **Policyholder history.** The policyholder page lists every transaction in plain words, with the effective date, the recorded date and the broker's reason. Each statement line shows both of its dates.

## 2026-12-18 02:28 · Integration log evidence comes from production
`npm run evidence:export` writes the whole log to `docs/evidence/integration-log.json`, with `client_secret` values redacted. The dev branch has had no webhooks since the #10 reset, so the file is exported from production after the recorded demo run, which has webhooks, a refund, Mailtrap read-backs and a Replay.

## 2026-12-18 02:09 · Explain my bill falls back to a standard explanation, never to "AI unavailable"
The policyholder asked a question, so they always get an answer. If the model fails, times out, breaks the schema (Zod wants 3 to 5 sentences) or writes a dollar amount that is not in its input, the page shows a standard explanation built from the same statement (premium, paid, refunded, what is left) and says which kind it is. The check is literal: every `$` amount in the answer must appear in the JSON the model was sent ("$35" matches $35.00), so a total the model works out itself is rejected even when the arithmetic is right. With no OpenRouter key the button is hidden; the service still returns the standard explanation and logs nothing, because no call was made. A failed call now logs its real cause (e.g. a timeout), not only "AI unavailable".

## 2026-12-18 02:09 · What the model sees for Explain my bill
Only the statement, in the words the policyholder already sees: each line's date, its plain title ("Cyber Liability premium", "Your payment"), the signed amount, the balance after it, and for premium lines the `calc` (annual premium, covered days, term days, from, to, and the charged amount for a return premium). No names, emails, line or payment IDs, Stripe IDs or internal type names. On the dev policy with $35 due, the free model timed out twice at 10 s; `google/gemini-2.5-flash-lite` answered in 3.9 s and passed the check.

## 2026-12-18 02:02 · Email to action runs on a free model by default
`OPENROUTER_MODEL=liquid/lfm-3-1.7b:free`, one of three free models that list `structured_outputs` (checked 2026-12-18). On the scenario note, a cancellation note and an unrelated note it gave the right action. It takes 2 to 11 seconds against the 10-second limit, so it sometimes shows "AI unavailable, use the form". The other two free models were slower: GLM did not answer in 30 s, and Nemotron took 15 to 18 s. `google/gemini-2.5-flash-lite` answered the same notes correctly in about 2 s, for roughly $0.0001 a call; switching is one env change. The free tier allows 50 requests a day under 10 credits.

## 2026-12-18 02:02 · How a suggestion reaches the dialog, and what is logged
A usable suggestion redirects to the policy with `?suggestion=<id>`. The page reads it from `ai_suggestions` (this policy, still `suggested`) and opens the matching dialog with the date and reason filled in, the evidence quote shown, and the suggestion's id in a hidden field. Confirming links the transaction: `accepted` as suggested, or `edited` if the broker changed the date or reason. Linking happens after the transaction commits, and a failure there is only logged, because the money has already posted. Log statuses: `failed` (no answer, or a reply that breaks the schema), `rejected` (none or low confidence, or a check failed: the quote is not in the note, there is no date, the date is outside the term, a GL correction, or adding a coverage that is already live; since 06:03 also removing GL, a removal or correction on or after the day Cyber already ends, a limit change for Cyber, without limits, or to the limits already in force that day), `suggested`, `accepted`, `edited`. The limits are not compared for `edited`: with two options, a different limit on the same date is always the one already in force, which the engine refuses, so only a date or reason change can be confirmed. The quote check ignores differences in spaces only.

## 2026-12-18 01:47 · The policyholder sees words, not records
Coverage is one sentence per coverage that has not been replaced ("Cyber Liability ($1M aggregate) from Feb 22, 2027 to Jan 1, 2028."). A coverage that a cancellation ended on its start date "was cancelled before it started". Payments read "Card payment" or "Bank payment" with plain statuses (Not finished, Processing, Paid, Failed, Canceled) and no PAY- numbers. The policy number stays, because it is printed on every document. Refunds appear on the statement once Stripe confirms them; a separate refund list is left out.

## 2026-12-18 01:47 · Home cards reuse the policy workspace
Each card loads the same workspace as the policy page (balance, payable now, pending payments, latest document), so both pages always agree. That is one load per policy, which is fine for a customer's handful of policies.

## 2026-12-18 01:41 · One trace per line, built on the server for each audience
`traceStatement(workspace, audience)` explains every statement line from its `calc`, its description and the transaction, payment, refund and email behind it. The policyholder version keeps the same sentence, formula and balance, but replaces IDs, Stripe/Mailtrap references and transaction type names with plain words ("A start date on your policy was corrected"). It is computed with the page, so opening the drawer needs no request. The policyholder policy page gets its statement with "Why this amount?" in this ticket; #17 builds the rest of that page.

## 2026-12-18 01:41 · What the trace links
A reversal links to the line it reverses, and a correction's new charge "replaces" the charge its reversal took back. A refund links to the payment line it returns money from, and that payment lists the refunds taken from it. A failed refund's reversal is explained as Stripe's answer, not as the cancellation that started the refund. The trace uses the timeline's labels ("Correction: effective date"), so SPEC's example reads with that label.

## 2026-12-18 01:33 · The policy list's KPIs cover the whole book
Search narrows the table only; the KPI strip always sums every policy. "Premium" is the sum of policy premiums (earned premium for cancelled ones). "Total due" and "Total credit" add up positive and negative ledger balances; pending payments are not subtracted, as they are not on the ledger yet. The list loads every policy and searches in memory, which is fine at trial scale.

## 2026-12-18 01:33 · "Last activity" is the newest ledger line or payment change
Every transaction posts ledger lines, so that covers issues, endorsements, corrections, cancellations, payments and refunds. Payment changes are added because a started, pending or failed payment posts no line. The list is ordered by last activity, newest first. The Coverages column shows the coverages that are not replaced: on a cancelled policy, the ones it had when it was cancelled.

## 2026-12-18 01:27 · "New scenario policy" reuses the seeded Acme Robotics customer
Each click issues a new policy (CVL-2027-000002, …) for the existing Acme Robotics customer, so `owner@acmerobotics.test` sees every copy. No new customer or login is created. If the seed has not run, the button says "Acme Robotics Inc. not found."

## 2026-12-18 01:27 · The scenario checks the golden nets
The scenario passes 365000 (GL) and 153000 (Cyber from Mar 1) as its expected nets, like a broker confirming a preview. If the rating ever changed, the button and the seed would stop with "Policy changed, preview again" instead of quietly building a different scenario.

## 2026-12-18 01:25 · PDFs print a minus as "-"
Replaces the last sentence of the 01:15 "built-in Helvetica" entry. Endorsements and cancellation notices list their ledger lines with signs, like the statement, so negative amounts and return-premium formulas print with an ASCII hyphen ("-$1,840.00") instead of the "−" the font lacks. The screens keep "−".

## 2026-12-18 01:25 · A document can be stored without an email
Every policy action takes `email: false`: the document is rendered and stored, and no email row is queued or sent. The seed and "New scenario policy" (#10) use it, as SPEC says they send no email; without it they would show `failed` "Mailtrap not configured" rows.

## 2026-12-18 01:25 · The cancellation notice shows the refund as started
The notice lists the refund rows the cancellation created (amount and the payment they go back to). Stripe answers after the document is stored, and documents are never re-rendered, so a refund that later fails does not change the notice; the policy page shows the failure and "Refund credit" starts a new refund.

## 2026-12-18 01:15 · A document is rendered inside its transaction
The declarations PDF is rendered from the plan inside the T1 database transaction and stored in `documents.pdf` there, with its email row `queued`. So a document exists exactly when its transaction does, and it can only show that transaction's numbers. Rendering is in-process (no network), so the rule "no external calls inside a transaction" still holds; the email goes out after commit. Rendering adds a few milliseconds to each issue.

## 2026-12-18 01:15 · Resend reuses the email row
The spec names the action `resendDocument(documentId)`. "Resend" sits on a failed email, so it takes the email's ID and sends that same row again with the stored PDF: `failed` → `queued` (a compare-and-set, so a double click sends once) → `sent` or `failed`. Every attempt has its own row in the integration log, so the earlier failure is not lost.

## 2026-12-18 01:15 · Each "Check emails" read is its own log row
A read is logged under `<transaction ID>:read:<uuid>` with the messages Mailtrap returned, instead of sharing one key per transaction (which would show as "sent n times"). A failed read is logged with its error and the action says Mailtrap did not answer.

## 2026-12-18 01:15 · PDFs use the built-in Helvetica
No font file is embedded. Built-in Helvetica only covers WinAnsi characters, so PDFs must not use the "−" minus sign that `formatMoney` puts on negative amounts; a cancellation notice writes a returned amount as a positive figure with words ("returned"). Hyphenation is off so limits wrap at spaces.

## 2026-12-18 00:53 · A cancelled coverage ends on the cancel date, never before its start
Cancelling sets each live coverage's end date to the cancel date. A coverage that had not started yet (Cyber from Mar 1, cancelled Feb 1) would then end before it starts, so its end date is the later of its start and the cancel date: zero days covered, matching its full return premium.

## 2026-12-18 00:53 · The timeline's net counts premium lines only
The refund that a cancellation starts posts its `refund` line linked to the cancellation transaction, so the trace drawer can show which cancellation it came from. The timeline's "net" for a transaction is the premium change (charges, reversals, return premiums), so it leaves that refund line out; otherwise a fully refunded cancellation would show a net of $0.00.

## 2026-12-18 00:36 · Service tests on a local Docker Postgres
Replaces the 21:52 entry below. The Neon `test` branch is in London (eu-west-2): about 180 ms a query from Indonesia, and the service tests make thousands of sequential queries, so a full `npm test` took 9 to 16 minutes and a dropped connection failed tests that had nothing wrong with them. The service tests now run on Postgres 18 (Neon's major version) in a Docker container from `compose.yaml`, data in memory, bound to 127.0.0.1 only: `npm run test:db`, then `npm test` migrates it and truncates it between tests as before. A full run takes about 6 seconds. Dev and production stay on Neon; the Neon `test` branch is kept, its URL commented out in `.env.local`, as the fallback.

## 2026-12-18 00:06 · "Refund credit" checks the amount on its button
The spec gives `refundCredit` only a `policyId` and calls it one click. The button shows the amount ("Refund credit $35.00") and sends it along; under the policy lock the server compares it with the refundable credit and refuses with "Policy changed, preview again" if they differ, the same check every other money action makes. With nothing refundable left (a refund already on its way), it refunds nothing and says so. A refund whose Stripe call got no answer stays `pending` with the error in `failure_reason`, which is what the "Stripe said" column shows next to "Retry refund"; Stripe's answer clears it.

## 2026-12-17 23:40 · A correction points at the transaction it replaces
The spec has `corrects_transaction_id` but does not say what it holds after a second correction. It holds the transaction that created the coverage being corrected: the first correction of Cyber corrects T2, a second one corrects T3 (the first correction), not T2 again. That matches the money: the second correction reverses T3's charge. The timeline shows it as "corrects CVL-…-T3".

## 2026-12-17 23:17 · Endorsements need a reason
The spec lists `reason` as an input of every endorsement. Confirm refuses an empty one ("Give a reason; it is kept on the timeline."), so every T2+ on the timeline says why it happened. Preview does not need it. _Superseded on 2026-12-18 02:28: the reason is required before Preview too._

## 2026-12-17 22:44 · A bank payment Stripe never answered stays open
A card session nobody saw only expires, so a failed create cancels its card payment. A confirmed bank PaymentIntent can still collect money even if its answer was lost, so the bank payment row stays `open` and its webhook finds it by metadata. The policyholder is told it may show up shortly; paying again meanwhile can only overpay, which becomes a credit.

## 2026-12-17 22:44 · A second call on the same Stripe object is logged under its idempotency key
Outbound log rows are unique per external ID. A create call logs under the object ID it returned; a later call on that same object (cancelling a pending PaymentIntent) logs under its own idempotency key, with the object ID in the payload, so it gets its own row instead of updating the create's.

## 2026-12-17 22:13 · The Checkout Session carries `metadata.payment_id` too
The spec names `payment_intent_data.metadata.payment_id`. The session itself also gets `metadata.payment_id`, so a `checkout.session.*` event that beats our save of the session ID still finds its payment, the same rule as every other Stripe object.

## 2026-12-17 22:13 · A Checkout Session Stripe never answered cancels its payment
If creating the session fails, the payment row (already `open`) becomes `canceled` and the policyholder sees "Stripe did not answer, so nothing was charged. Try again." The next click is a new row and a new key. If Stripe did create the session, it expires and its event finds the row by metadata: `already_applied`.

## 2026-12-17 22:13 · A handled webhook event is never set back to `error`
A duplicate delivery of a handled event that then fails (Stripe down on retrieve) returns 500 but leaves the stored outcome as it was, so the integration log never shows a handled event as failed.

## 2026-12-17 21:52 · Idempotency keys carry the row's UUID
The spec's keys were `${displayId}:${action}` (`PAY-000001:create`). Stripe keeps a key for 24 hours and replays the first response for it, or errors when the parameters differ, and a key must be unique within the account. Dev and production share one Stripe sandbox and both start their sequences at 1, and `db:reset` restarts them, so `PAY-000001:create` would come back with another database's PaymentIntent. Keys are now `${displayId}:${action}:${row uuid}`: still readable in the Stripe dashboard, unique across databases and resets, and the same for every retry of one row.

## 2026-12-17 21:52 · Service tests on a Neon `test` branch
`npm test` runs the pure engine tests and, when `TEST_DATABASE_URL` is set, the service tests against a Neon `test` branch (no expiry, migrated by the test run, truncated between tests) with a fake Stripe client passed in. The tests refuse a URL on dev's host. Without the variable the service tests are skipped with a warning, so a fresh clone still runs `npm test`.

## 2026-12-17 21:38 · A return premium's trace carries what was charged
A return premium is charged − earned, not a pro-rata share of the unused days: the two can differ by a cent when a day count lands on an exact half cent (annual 100001 in a 366-day term, cancelled at day 183). So its `calc` describes the earned part (used days, coverage start to cancel date) and adds `chargedCents`; the trace shows charged − earned exactly, and Explain my bill finds every figure in its input. A return that rounds to zero (a tiny premium cancelled near the term end) posts no line, since the ledger refuses a zero amount.

## 2026-12-17 21:24 · Cache Components off
Next 16.5's `create-next-app` turns on `cacheComponents` by default. Coverline leaves it off: every page reads the session cookie and live money data on each request, so there is nothing worth prerendering, and Cache Components refuses the `export const runtime = 'nodejs'` that the PDF routes need for `@react-pdf/renderer`. Pages stay plain dynamic Server Components. In the same file, `next dev` is told not to write an `AGENTS.md`: this repo keeps its agent rules in `CLAUDE.md`.

## 2026-12-17 19:17 · A failed refund is refunded again with "Refund credit"
A failed refund puts the credit back, and "Refund credit" already refunds the refundable credit as a new refund row with a new idempotency key, so a separate retry path for failures is gone. "Retry refund" stays only for a refund whose Stripe call never got an answer: it resends the same request with the same key.

## 2026-12-17 19:17 · `already_applied` in the integration log
When an action has already applied Stripe's response, the webhook that follows describes a state the record is already in: not a duplicate delivery, not an older event. It gets its own outcome, `already_applied`, so the log never claims an event changed something it did not.

## 2026-12-17 19:12 · Real clock everywhere, ordered by sequence
Recorded dates are always the real moment, the seed included. The seed used to write story dates (T2 recorded Mar 1 2027) that lie in the future of the real clock, so a reviewer's correction in January would have been recorded before the change it corrects. Effective dates stay in 2027; timeline and statement are ordered by transaction and line sequence, never by date. The seed now builds the scenario policy through the same code as "New scenario policy".

## 2026-12-17 19:12 · One premium figure, no "today" in money code
The policy header and the broker KPI show the policy premium: the sum of charges, reversals and return premiums. While active it is the full-term price; once cancelled it is the earned premium. "Earned premium to date" is gone: it needed a "today" and read $0.00 until the term starts.

## 2026-12-17 19:12 · Cancellation takes effect when recorded
A cancellation can be effective months after the click (the scenario cancels on Jul 1 2027). The policy shows "Cancelled · effective Jul 1, 2027" at once and the refund goes out at once. No scheduled state and no job that changes the status later.

## 2026-12-17 19:12 · Pending refunds count against the credit
A refund only posts its ledger line once Stripe says it succeeded, so the ledger alone does not show money already on its way back. Refundable credit = credit − pending refunds, for both "Refund credit" and cancellation. Without it, refunding a $35.00 credit and then cancelling before Stripe answers would refund the $35.00 twice.

## 2026-12-17 19:12 · Stripe's immediate answer goes through the webhook's code
A card refund usually comes back `succeeded`, a seeded card payment `succeeded`, a bank confirm `processing`. Actions apply that response with the same compare-and-set function the webhook uses, so refunds complete even without `stripe listen`, and the webhook that follows finds the work done.

## 2026-12-17 19:12 · Broker can cancel a stuck pending payment
A bank payment made with the "stays pending" test account never settles, and cancellation is refused while a payment is pending, so one click could lock a policy for good. The broker gets "Cancel pending payment", which cancels the PaymentIntent in Stripe; `payment_intent.canceled` joins the webhook events.

## 2026-12-17 19:12 · Every ledger write locks the policy
Webhooks lock the policy row too, not only broker actions, so a payment that lands during a cancellation cannot be missed by its refund. Cancel's Confirm also checks the refund amount the broker saw, not only the net premium change.

## 2026-12-17 19:12 · One charge per coverage, refunded amount computed
A correction creates a new coverage row, so each coverage row has exactly one charge and at most one return premium; partial unique indexes enforce it and every reversal must name the line it reverses. `payments.refunded_cents` is dropped: it repeated what the refund rows say and would need updating on every refund success, failure and reversal.

## 2026-12-17 19:12 · One login per customer email
Every new customer gets a policyholder login with its email, and login emails are unique, so a customer whose email already has a login is refused with a plain message. Issuing a new policy to an existing customer is a next step; "New scenario policy" is the only way to add one today.

## 2026-12-17 19:12 · Overpayment becomes a credit
A payment's amount is fixed when it starts, so a customer can pay twice (an abandoned Checkout finished later) or pay after a correction lowered the premium or after a cancellation. The extra shows as a credit and the broker refunds it with "Refund credit"; no code expires open Checkout Sessions.

## 2026-12-17 18:37 · Refunds can fail after they succeed
Stripe can report a refund `succeeded` and later `failed` (test card 5126 does it within minutes; live refunds up to about 30 days later). So `succeeded` is not final for refunds: a later failure posts a `refund_reversal` line that undoes the refund line and puts the credit back. Retry refund creates a new refund row with a new idempotency key, because reusing the key only returns Stripe's saved first response. _Superseded on 2026-12-17 19:17: "Refund credit" makes the new refund row and key; "Retry refund" only resends a call Stripe never answered, with the same key._

## 2026-12-17 18:37 · Webhook events are recorded in the transaction that applies them
Storing the event before processing it would turn Stripe's retry of a failed delivery into a "duplicate" that is never processed. The event row now commits with its effect, a row left at `error` is processed again, and the handler applies the object retrieved fresh from Stripe with a compare-and-set on status. Events for payments this database does not have return 200 as `ignored_unknown`.

## 2026-12-17 18:37 · 12-month terms only
The brief mentions start and end dates. The formula `annual × covered days ÷ term days` is only right for 12-month terms (a 6-month term would charge a full year), so the end date is always start + 1 year: shown on the form, not entered. Short terms are a next step.

## 2026-12-17 18:37 · Every new customer gets a policyholder login
Without it, a policy the broker issues during review has nobody who can sign in and pay, and the brief asks to use both roles. Creating a customer also creates a policyholder user (customer email + demo password), shown after issuing. The seeded "customer with no policy" is gone.

## 2026-12-17 18:37 · Documents are stored, not re-rendered
A declarations PDF re-rendered after a correction would show the corrected dates. Each PDF is rendered once at its transaction, stored in Postgres, attached to the email and served for downloads.

## 2026-12-17 18:37 · Mailtrap email budget
The free sandbox allows 50 emails a month, keeps the newest 10 and accepts 1 every 10 seconds. The seed and "New scenario policy" send no email, local runs send none unless the token is set, and a rejected send stays `failed` with Resend. Mailtrap remains the second live sandbox.

## 2026-12-17 18:37 · Database driver and branches
Neon now recommends a standard `pg` pool with `attachDatabasePool` on Vercel Fluid compute, so Drizzle runs on `node-postgres` instead of the serverless WebSocket Pool; both support the transactions `select … for update` needs. Migrations use the direct connection. Local work uses a Neon `dev` branch so a reset never touches what reviewers see.

## 2026-12-17 18:37 · Built against current versions
Next.js 16 (`proxy.ts`, async request APIs, no `next lint`), stripe-node 23 on API `2026-11-18.endive` (`allowed_payment_method_types`; `payment_method_types` now returns a 400) and mailtrap 6 (`sandboxId`).

## 2026-12-17 19:02 · Adaptive Pricing turned off per Checkout Session
The sandbox had Adaptive Pricing on by default, so a customer browsing from Indonesia would be charged in IDR while the ledger expects USD cents. Every Checkout Session sends `adaptive_pricing: { enabled: false }`. This is enforced in code rather than relying on a Dashboard setting someone could change.

## 2026-12-17 (planning) · Track 1, Policy administration
Closest to Corgi's core business: issuing and administering policies, where the role's underwriting, finance and internal-tooling work meet. Everything below serves one goal: every amount traces to an action and a payment.

## 2026-12-17 (planning) · One product, fixed prices
Startup Liability with GL ($3,650/yr) and Cyber ($1,825/yr), stored as RATING_V1 and copied onto each coverage. Pricing is not what is being tested; traceability is.

## 2026-12-17 (planning) · Day count and rounding
Real days, start date counts, end date does not. Round half up once per line, in integer cents. Return premium = charged minus earned, so charged minus returned always equals earned.

## 2026-12-17 (planning) · Append-only ledger
A database trigger refuses updates and deletes on ledger_entries. Corrections reverse the old line and post a new one, so the customer and the broker always see the original charge.

## 2026-12-17 (planning) · Pro-rata cancellation, no penalty
Simplest fair rule. Short-rate penalties and minimum earned premium are listed as next steps.

## 2026-12-17 (planning) · Payments post only on success
Pending payments are shown and subtracted from "payable now" but do not touch the ledger. Failed payments never post.

## 2026-12-17 (planning) · Credits: automatic refund on cancel, manual otherwise
The brief asks cancellation to process the refund, so it does. A credit from a correction stays on the account until the broker refunds it.

## 2026-12-17 (planning) · Refund the largest payment first
Usually means a single Stripe refund, which is easier for the customer and for reconciliation. Only succeeded payments are refunded.

## 2026-12-17 (planning) · No cancellation while a payment is pending
Avoids refunding money that has not arrived yet.

## 2026-12-17 (planning) · Corrections only on active policies
Correcting a cancelled policy would also need re-running the cancellation; out of scope.

## 2026-12-17 (planning) · Stripe and Mailtrap as the two sandboxes
Stripe carries all money movement. Mailtrap's Email Sandbox receives the policy documents, because issuing documents is part of issuing a policy. Postmark was the first choice, but it needs a sender domain we own; the Mailtrap sandbox needs none. Mailtrap has no sandbox webhooks, so Coverline reads the sandbox back to confirm each email landed.

## 2026-12-17 (planning) · Stripe sandbox set to the United States
Stripe is invite-only in Indonesia and the bank (ACH Direct Debit) path needs a US account, so the Stripe sandbox is a blank sandbox whose country is United States. Test mode only; the account is never activated.

## 2026-12-17 (planning) · Bank payments through Stripe test tokens
Server-confirmed PaymentIntents with test bank tokens show pending and failed states without building a bank-linking UI.

## 2026-12-17 (planning) · Neon instead of Supabase
Supabase pauses free projects after a week of low activity; Neon wakes on the first request, so reviewers can open the app any time.

## 2026-12-17 (planning) · Side effects after commit
Emails and Stripe refunds are sent after the money transaction commits, with Resend and Retry buttons, so the ledger is never half-written.

## 2026-12-17 (planning) · AI suggests, the engine decides
An OpenRouter model turns a broker's note into a pre-filled action and explains bills in plain words. It never calculates or posts money: the engine computes, the broker confirms, and every suggestion is logged in ai_suggestions.
