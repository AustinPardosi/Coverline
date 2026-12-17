# Build prompts
 
Paste these into your coding agent one at a time, in order. Each phase ends with checks; do not move on until they pass. Phase numbers match the 24-hour build plan in `docs/SPEC.md`.
 
Before Phase 1, do the account setup yourself (Stripe account plus a blank sandbox set to United States, Mailtrap Email Sandbox with API token and sandbox ID, Neon project with a `dev` branch for local work, GitHub repo `coverline`, Vercel account) and put the keys in `.env.local`. The spec is already in `docs/SPEC.md`.
 
---
 
## Phase 1: skeleton in production (hours 1 to 3)
 
```text
Read CLAUDE.md and docs/SPEC.md fully before writing code.
 
Scaffold the Coverline app:
1. Next.js App Router + TypeScript + Tailwind + shadcn/ui. Add the npm scripts listed in CLAUDE.md.
2. Drizzle on drizzle-orm/node-postgres with one module-level pg Pool registered with attachDatabasePool (CLAUDE.md "Stack"); drizzle-kit uses DATABASE_URL_UNPOOLED. Implement the schema exactly as in SPEC "Data model" plus the ai_suggestions table from "AI features". Include in migrations: the append-only trigger on ledger_entries, the five partial unique indexes (one payment line per payment, one refund line and one refund_reversal per refund, one charge and one return premium per coverage), the policy_balances view (with ::bigint), and one sequence per display-ID prefix (customer, policy_number, ledger, payment, refund, document).
3. Auth with iron-session + bcryptjs (await cookies(); Next 16). Login page with email/password plus "Continue as broker" and "Continue as policyholder" buttons. proxy.ts guards /broker/* and /account/*; every action re-checks the session.
4. A minimal seed with the two demo users from CLAUDE.md and the Acme Robotics customer (no policy yet).
5. Empty placeholder pages for every route in SPEC "Pages and UI".
 
Checks: npm run typecheck, npm run db:migrate on Neon, both demo logins work locally. Then tell me exactly what to set in Vercel env vars so I can deploy.
```
 
## Phase 2: policy engine (hours 3 to 6)
 
```text
Build the pure domain engine in src/domain exactly as SPEC "Policy engine" and "Money rules" describe:
types.ts, money.ts (roundHalfUp, proRata in integer cents), dates.ts (daysBetween and termEnd, UTC, end exclusive), rating.ts (RATING_V1), engine.ts (planIssue, planAddCoverage, planCorrection, planCancellation, planRefundAllocation), statement.ts (buildStatement with running balance).
 
Write src/domain/__tests__ covering every row of the "Golden numbers" table in CLAUDE.md and every unit test in SPEC "Testing", including the rounding property test over every cancel date and the named errors.
 
Rules: no imports from src/server or src/app, no Date.now(), no env. Every PlannedEntry has calc and a plain-English description like "Cyber Liability premium, Feb 22 2027 to Jan 1 2028 (313 days)".
 
Checks: npm test all green. Show me the test output.
```
 
## Phase 3: broker core (hours 6 to 9)
 
```text
Build the broker side on top of the engine:
1. policyService with the transaction pattern from CLAUDE.md "Concurrency and safety" (lock policy row, re-plan, compare expectedNetCents, write).
2. /broker/customers/new: one form for customer + term start (end shown as start + 1 year) + optional Cyber from day one, live premium preview, submit = createCustomerAndIssuePolicy (T1), which also creates the customer's policyholder login and shows it. After the commit, create the Stripe Customer and store its cus_ id.
3. /broker: KPI strip and searchable policy table.
4. /broker/policies/[id]: header with Amount due / Credit, coverages card, Timeline and Statement tabs.
5. Add coverage dialog: form, Preview (MoneyPreview with each line, its formula, net change, new balance), Confirm. Server Actions previewAddCoverage / addCoverage.
 
Checks: typecheck, tests, and walk me through issuing CVL-2027-000001 and adding Cyber from 2027-03-01 (expect +$1,530.00).
```
 
## Phase 4: Stripe payments (hours 9 to 12)
 
```text
Add Stripe payments following CLAUDE.md "Integrations":
1. startCardPayment: payments row (open) + Checkout Session (allowed_payment_method_types ['card'], adaptive_pricing { enabled: false }, inline price_data), redirect to it, success URL /account/payments/return.
2. startBankPayment with a test outcome picker (success, processing, insufficient_funds) using the pm_usBankAccount_* tokens, server-confirmed PaymentIntent with allowed_payment_method_types ['us_bank_account'], mandate_data and metadata.payment_id.
3. POST /api/webhooks/stripe: raw-body signature check, fresh retrieve of the object, the 5-step webhook pipeline from CLAUDE.md (event row in the same DB transaction, policy row lock, compare-and-set status, already_applied / ignored_unknown / ignored_stale), payment line posted in that transaction.
4. Idempotency-Key on every Stripe POST, outbound calls logged in integration_events.
5. /broker/integrations: log table with filters, expandable JSON, delivery_count shown as "duplicates ignored: n", and a Replay button that runs a stored inbound payload through the handler again.
6. cancelPendingPayment (broker): cancel a PaymentIntent stuck in processing and apply the returned object. Every action that gets a Stripe object back (bank confirm, cancel) applies it with the webhook's apply function.
 
If the server-confirmed bank path fights you (mandate or customer errors, or confirm returns requires_action), stop and tell me before switching to the Checkout fallback in SPEC "Risks and fallbacks".
 
Checks: with stripe listen running, pay by card, pay by bank (processing stays pending, insufficient_funds fails), replay an event and show the ledger did not change.
```
 
## Phase 5: the test scenario (hours 12 to 15)
 
```text
Implement the Track 1 scenario:
1. Correct effective date dialog (T3) with Preview and Confirm, both directions (earlier = amount due, later = credit).
2. Statement shows reversed lines struck through with "reversed by L-x"; superseded coverage rows greyed with "replaced by T3".
3. TraceDrawer on every statement line exactly as SPEC "Pages and UI" describes (plain sentence, formula, caused by, linked lines, balance before and after, broker-only Stripe/Mailtrap IDs).
4. Refund credit action (broker): refunds the refundable credit (credit - pending refunds) via planRefundAllocation, Stripe refunds after commit, Stripe's response applied at once.
5. A broker-only "New scenario policy" button (createScenarioPolicy) that creates a fresh, fully paid copy of the scenario for Acme Robotics (GL + Cyber from Mar 1, real Stripe test payments confirmed on the server with pm_card_visa, payment lines posted through the webhook's own function, no emails).
 
Checks: on a fresh scenario policy, correct Cyber to 2027-02-22 and confirm $35.00 due with all three lines visible; on another, correct to 2027-03-08 and refund the $35.00 credit.
```
 
## Phase 6: cancellation and refunds (hours 15 to 17)
 
```text
Implement cancellation (T4) with Preview and Confirm per SPEC "Policy engine": refuse while a payment is pending, post return_premium lines, set policy cancelled and coverage end dates, then after commit start one Stripe refund per allocation slice. Handle refund.created / refund.updated / refund.failed: post the refund line on succeeded; if a refund that already succeeded later fails, post a refund_reversal that undoes it; on failure the credit is back and "Refund credit" refunds it again as a new refund row with a new RFD- id and idempotency key; "Retry refund" only resends a call Stripe never answered, with the same key. Cancellation refunds only the refundable credit (credit - pending refunds), and its Confirm also checks expectedRefundCents.
 
Checks: cancel the scenario policy on 2027-07-01 and confirm GL -$1,840.00, Cyber -$920.00, one refund of $2,760.00, final balance $0.00. Then pay a policy with card 4000 0000 0000 5126, cancel it, and show the refund line, then (a few minutes later) its refund_reversal, the credit back, and Refund credit refunding it again.
```
 
## Phase 7: documents (hours 17 to 19)
 
```text
Add documents and email:
1. @react-pdf/renderer templates: Declarations, Endorsement (shows old and new dates for corrections), CancellationNotice (shows refund amount). Route GET /api/documents/[id] with runtime nodejs and session checks.
2. emailService sends to the Mailtrap Email Sandbox after commit for T1 to T4, using the official mailtrap Node client in sandbox mode as CLAUDE.md describes. Every subject ends with the transaction display ID. Store the returned message ID, set status sent, log the outbound call.
3. checkEmails Server Action (broker): read the sandbox's messages through the Mailtrap API, match by transaction ID in the subject plus recipient, mark rows captured, log each read as an outbound row. Show a "Check emails" button and the status badges (queued, sent, captured, failed) on the Documents tab.
4. Resend button on failed emails.
Render each PDF once and store it in documents.pdf; emails attach those bytes and GET /api/documents/[id] serves them. Mailtrap free plan: 50 emails a month, 1 per 10 seconds, so the seed and createScenarioPolicy send none, and an unset MAILTRAP_API_TOKEN means "not configured", not a crash. Check the mailtrap 6.x README for the exact send and response shapes (sandboxId, message_ids); do not guess them.
 
Checks: issue a policy and see the email with the PDF attached in the Mailtrap sandbox; click "Check emails" and see it marked captured.
```
 
## Phase 8: policyholder side and polish (hours 19 to 21)
 
```text
1. /account and /account/policies/[id]: coverage in plain words, Amount due, Pay by card / Pay by bank (test), pending notice, statement with "Why this amount?" on every line, documents.
2. Full seed script: demo users and CVL-2027-000001 for Acme Robotics, fully paid with Cyber from Mar 1, using real Stripe test payments; built through the same service as createScenarioPolicy, at the real time (SPEC "Testing", Seed). db:reset uses TRUNCATE ... RESTART IDENTITY CASCADE and refuses to run against the production branch.
3. UI polish pass against CLAUDE.md "UI rules": empty states, loading and error states, tabular numbers, badges.
 
Checks: run the whole "Manual run before recording" checklist in SPEC "Testing" on production and report each item.
```
 
## Phase 9: AI helpers (only if Phase 5 is done; 2 hours max)
 
```text
Add the OpenRouter helpers from SPEC "AI features" and CLAUDE.md:
1. Email to action on the broker policy workspace: paste a note, get the structured suggestion, validate (Zod, quote is a substring, coverage exists, date in term), then open the existing dialog pre-filled. The broker still previews and confirms. Log to ai_suggestions and link transaction_id when confirmed; show "AI suggested, broker confirmed" on the timeline.
2. Explain my bill for the policyholder: input only statement lines + calc; reject any answer containing a dollar amount not in the input and fall back to a template.
3. With OPENROUTER_API_KEY unset, both buttons hide and everything else works.
 
Checks: paste "Acme confirmed Cyber actually started on Feb 22, see signed application" on a fresh scenario policy and show the pre-filled correction with net +$35.00.
```
 
## Phase 10: submission and review (hours 21 to 23)
 
```text
1. Write README.md following the outline in SPEC "Submission" (Track 1 at the top, live URL, demo logins, 2-minute reviewer path, integrations table live vs simulated, money rules, architecture, run locally, what I simplified and what comes next, how I used AI).
2. Export the integration log to docs/evidence/integration-log.json.
3. Then act as a strict Corgi reviewer: score the app against the rubric (financial understanding 30, working app 25, sandbox integrations 20, debrief 15, engineering judgment 10), list the top 5 gaps, and fix the ones that take under 20 minutes.
```
 