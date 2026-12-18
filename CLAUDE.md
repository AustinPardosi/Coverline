# Coverline
 
Corgi work trial, **Track 1: Policy administration**.
 
Coverline is a policy admin platform. A **broker** issues, changes, corrects and cancels a commercial insurance policy. A **policyholder** pays, follows their coverage and reads a statement where every dollar traces back to an action and a Stripe record.
 
- Full spec (source of truth): `docs/SPEC.md`
- Decisions: `docs/decision-log.md`
- Phase-by-phase prompts: `docs/PROMPTS.md`
- Vocabulary: `GLOSSARY.md` (use its terms in code, UI and docs)
 
If this file and `docs/SPEC.md` disagree, stop and ask me.
 
---
 
## Stack
 
- Next.js 16 (App Router) + TypeScript, Server Actions for user actions, route handlers only for webhooks and PDFs
  - Next 16.5 ships its own docs in `node_modules/next/dist/docs/`: read the relevant one before using an API you are unsure of. Cache Components is off and `next dev` is told not to write an `AGENTS.md` (`next.config.ts`).
  - Next 16: route guards live in `src/proxy.ts` (the old `middleware.ts`, Node runtime; Next looks for it beside `app/`, so with `src/` it goes in `src/`); `cookies()`, `headers()` and `params` must be awaited; `next lint` no longer exists.
- Tailwind + shadcn/ui
- Postgres on Neon, Drizzle ORM + drizzle-kit migrations
  - `drizzle-orm/node-postgres` on one module-level `pg` Pool, registered with `attachDatabasePool(pool)` from `@vercel/functions` (Neon's recommendation for Vercel Fluid). We need interactive transactions for `select ... for update`; the Neon HTTP driver cannot do them.
  - The app uses the pooled `DATABASE_URL`; drizzle-kit uses the direct `DATABASE_URL_UNPOOLED`.
  - Local work runs on a Neon `dev` branch; only Vercel uses `production`.
- Zod for every action input, webhook payload and AI reply
- `iron-session` + `bcryptjs` for auth (two roles: `broker`, `policyholder`)
- `stripe` Node SDK (v23, API `2026-11-18.endive`), **test mode only**, keys from a blank Stripe sandbox whose country is United States
- `mailtrap` Node SDK (6.x), **Email Sandbox only** (sandbox mode, no domain needed)
- `@react-pdf/renderer` for PDFs (routes that render PDFs set `export const runtime = 'nodejs'`)
- Vitest for tests
- OpenRouter (optional AI helpers), server side only
- Hosting: Vercel Hobby, deploy from `main`
 
Pre-approved, no need to ask: `drizzle-kit`, `pg` + `@types/pg`, `@vercel/functions`, `tsx`, `eslint` + `eslint-config-next`, `typescript` + `@types/*`, and whatever the `shadcn` CLI installs for a component. Do not add other libraries without asking me first.
 
## Commands
 
Create these scripts in `package.json` if they do not exist:
 
```bash
npm run dev          # next dev
npm run build        # next build
npm run typecheck    # next typegen && tsc --noEmit (typegen writes PageProps / LayoutProps)
npm run lint         # eslint . (Next 16 removed next lint)
npm test             # vitest run: unit tests, plus service tests on the local Docker Postgres when TEST_DATABASE_URL is set
npm run test:db      # docker compose up -d --wait test-db: Postgres 18 in memory on 127.0.0.1:54329, for the service tests only
npm run test:watch
npm run db:generate  # drizzle-kit generate
npm run db:migrate   # apply migrations (drizzle.config.ts: process.loadEnvFile('.env.local'), DATABASE_URL_UNPOOLED)
npm run db:seed      # tsx --env-file=.env.local ...: skips what is already there: demo users, Acme Robotics, scenario policy, the six-customer demo book (real Stripe test payments, no emails)
npm run db:reset     # TRUNCATE ... RESTART IDENTITY CASCADE, then seed
npm run stripe:listen  # stripe listen --events <the 13 webhook events> --forward-to localhost:3000/api/webhooks/stripe (CLI 1.56 requires --events)
```

Env lives in `.env.local` only. Scripts load it with Node's `--env-file` / `process.loadEnvFile`; do not add dotenv.
 
After any change in `src/domain/`, run `npm test`. Before saying a phase is done, run `npm run typecheck && npm test`.
 
## Folder layout
 
```text
src/
  app/                 # pages, route handlers (webhooks, PDFs)
  components/          # TraceDrawer, StatementTable, PolicyTimeline, MoneyPreview, StatusBadge, Money
  domain/              # PURE money logic: types, money, dates, rating, engine, earned, commission, journal + __tests__
  server/
    db/                # schema, client, seed, reset
    services/          # policy, payment, refund, document, email, event, ai
    integrations/      # stripe, mailtrap, openrouter
    auth/              # session, guards
    actions/           # Server Actions
  pdf/                 # Declarations, Endorsement, CancellationNotice
  proxy.ts             # /broker/* = broker only, /account/* = policyholder only (actions re-check the session and ownership)
drizzle/               # migrations (include the append-only trigger and display-ID sequences)
docs/                  # SPEC.md, decision-log.md, PROMPTS.md, evidence/
```
 
**Layer rule:** pages and actions call services. Services call the domain engine and the integrations. The domain engine calls nothing: no database, no network, no `Date.now()`, no env vars. Pass "today" in as an argument.
 
---
 
## Money rules (never break these)
 
1. **Money is integer cents.** `$35.00` is `3500`. No floats in money math, no `toFixed` in calculations. Format only at the UI edge.
2. **One formula:** `amount = roundHalfUp(annualPremiumCents * coveredDays / termDays)`, done with integers.
3. **Days:** dates are `'YYYY-MM-DD'` strings, UTC math. Start date counts, end date does not. `termDays` = real days in the term (365, or 366 if it includes Feb 29). Every term is 12 months: end = `termEnd(start)` (same day next year, Feb 29 → Mar 1), shown but never entered, because the formula only holds for 12-month terms.
4. **Rating `RATING_V2`:** annual premium = `max(minimum, proRata(revenueCents, ratePerThousandCents × factorPercent, 100_000 × 100))`, on the policy's `annual_revenue_cents` (`rate()` in `rating.ts`). `GL` = 146 cents per $1,000 of revenue, minimum 100000 ($1M per occurrence, $2M aggregate). `CYBER` = 73 cents per $1,000, minimum 75000 ($1M aggregate). A limit change can move GL to $2M per occurrence, $4M aggregate at a 150% factor (`GL_LIMITS`). Acme's revenue, $2,500,000 (`DEMO_REVENUE_CENTS`), gives GL 365000, Cyber 182500, GL $2M/$4M 547500. Copy the annual premium onto the coverage row when it is created.
5. **Ledger is append-only.** Never UPDATE or DELETE `ledger_entries` (a DB trigger refuses it). A correction = a `premium_reversal` of the coverage's one charge + one new `premium_charge` on a new coverage row (a coverage row has exactly one charge and at most one return premium; partial unique indexes enforce it).
6. **Sign convention:** positive = customer owes more (`premium_charge`, `refund`, `dispute`). Negative = customer owes less (`premium_reversal`, `return_premium`, `payment`, `refund_reversal`, `dispute_reversal`). A reversal is the mirror of the line it reverses, so a reinstatement's reversal of a return premium is positive. Balance = sum of all lines. Positive = "Amount due", negative = "Credit".
7. **Payments:** only a succeeded payment posts a `payment` line, when the PaymentIntent (retrieved from Stripe) is `succeeded`. Pending payments are shown and subtracted from "payable now" but never touch the ledger. Failed payments never post. Payments are always for the full payable amount, fixed when they start; paying more than is due is allowed and becomes a credit. The broker can cancel a stuck pending bank payment (`cancelPendingPayment`). **Card disputes:** a `succeeded` payment is not final either. When Stripe withdraws a disputed payment's funds, post a `dispute` line (+amount, the customer owes it again); if the dispute is won and the funds are reinstated, post its mirror `dispute_reversal`. Both come from the dispute's `balance_transactions` (fees excluded), retrieved fresh, never from its status. An inquiry withdraws nothing and posts nothing. The broker answers with evidence or accepts through Stripe. A payment whose dispute makes Stripe refuse refunds (`is_charge_refundable: false`) is skipped by refund allocation.
8. **Refunds:** the `refund` line posts when Stripe says the refund `succeeded`. `succeeded` is **not final** for refunds: if Stripe later says `failed` (card 5126 does this after a few minutes), post a `refund_reversal` that undoes the `refund` line, so the credit is back. A refund that fails before succeeding posts nothing. Either way the credit is back and the broker refunds it again with "Refund credit": a **new** refund row with a new `RFD-` id and idempotency key. `retryRefund` only resends a call Stripe never answered, with the same key. **Refundable credit = credit - pending refunds**: Refund credit and cancellation both refund only that.
9. **Cancellation:** pro-rata, no penalty, when the insurer or broker cancels (the default). When the insured asks (`basis: 'short_rate'`), each coverage already in force returns 90% of its pro-rata return, `proRata(charged - earned, 90, 100)`, capped so at least 25% of its charge stays earned (`SHORT_RATE`; the line's `calc.rule` is `short_rate` or `minimum_earned`); a coverage with no used days returns everything either way. Cancel date inside the term (the term start = flat cancel, everything returned). Per coverage: `usedDays` floored at 0 (a coverage starting after the cancel date returns its full charge), `earned = proRata(annual, usedDays, termDays)`, `return_premium = -(charged - earned)`. Refuse to cancel while any payment is pending. The policy is `cancelled` as soon as the cancellation is recorded, even if the cancel date is later. If the balance goes negative, the cancellation refunds the refundable credit. Allocate refunds to the **succeeded** payment with the largest unrefunded amount first; never refund an open, pending, failed or canceled payment, or a disputed one Stripe will not refund.
10. **Corrections:** only on active policies, only for the Cyber add-on (GL always starts on the term start). New effective date must be inside the term and different from the current one. A second correction reverses the first correction's charge. Adding a coverage that is already live is refused. A credit from a correction stays until the broker clicks "Refund credit".
11. **Every planned line** carries `calc = { annualPremiumCents, coveredDays, termDays, from, to }` (a return premium adds `chargedCents`; its `coveredDays` are the used days) and a plain-English `description`. The trace drawer reads these.
12. **AI never calculates or posts money.** It only fills a form. The engine computes, the broker confirms.
 
## Golden numbers (tests must assert exactly these)
 
Policy CVL-2027-000001, term `2027-01-01` to `2028-01-01` (365 days).
 
| Case | Expected (cents) |
| --- | --- |
| days 2027-01-01 to 2028-01-01 | 365 |
| days 2028-01-01 to 2029-01-01 | 366 |
| Cyber from 2027-03-01 | 306 days, charge 153000 |
| Cyber corrected to 2027-02-22 | 313 days, charge 156500; lines -153000, +156500; net +3500 |
| Cyber corrected to 2027-03-08 | 299 days, charge 149500; net -3500 (credit) |
| Cancel 2027-07-01, fully paid | GL return -184000, Cyber return -92000, refund 276000 |
| Cancel 2027-07-01 with $35 unpaid | refund 272500 |
| Cyber corrected to 2027-03-08, credit not refunded, then cancel 2027-07-01 | GL -184000, Cyber -92000, refund 279500 |
| Cyber corrected to 2027-03-08, Refund credit 3500 still pending, then cancel 2027-07-01 | refund 276000 |
| Credit 3500 with a 3500 refund already pending, Refund credit | nothing to refund |
| Cyber corrected Mar 1 → Feb 22, then Feb 22 → Feb 15 | second correction: lines -156500, +160000; net +3500 |
| Cancel 2027-02-01, fully paid (Cyber from Mar 1) | GL -334000, Cyber -153000, refund 487000 |
| Cancel 2027-01-01 (term start), GL only, paid | GL -365000, refund 365000 |
| Cancel 2027-07-01 and refund, then reinstate | lines +184000, -365000, +365000, +92000, -153000, +153000; net +276000 due |
| Cancel 2026-12-18 or 2028-01-01 | `InvalidDateError` |
| Add Cyber when Cyber is live; correct GL | `InvalidCoverageError` |
| `termEnd('2027-01-01')`, `termEnd('2028-02-29')` | `'2028-01-01'`, `'2029-03-01'` |
| Leap term: 182500 × 306 ÷ 366 | 152582 |
| Refund allocation, payments 365000 / 153000 / 3500, refund 276000 | one slice of 276000 from the 365000 payment |
| Refund allocation, payments 365000 / 153000, refund 400000 | 365000 then 35000 |
| Refund allocation, failed 365000 + succeeded 153000, refund 3500 | one slice from the 153000 payment |
| Refund allocation, disputed 365000 (not refundable) + 153000, refund 3500 | one slice from the 153000 payment |
| Card dispute on the $1,530.00 Cyber payment, funds withdrawn, then won | `dispute` +153000 ($1,530.00 due again), then `dispute_reversal` −153000 |
| Full statement | 10 lines, running balance ends at 0 |
| Commission at 15% on T1 365000 / T2 153000 / T3 +3500 / cancel Jul 1 -276000 | 54750 / 22950 / 525 / -41400 (chargeback); a charge and its reversal net to 0 |
| Short-rate cancel 2027-07-01 (the insured asked), fully paid | GL -165600, Cyber -82800, refund 248400 |
| Short-rate cancel 2027-02-01, fully paid | GL -273750 (25% minimum earned), Cyber -153000 (not started), refund 426750 |
| Rounding property, annual 100000, every cancel date in term, 365- and 366-day terms | charged - returned = earned |
| Rating, revenue $2,500,000 | GL 365000, Cyber 182500, GL $2M/$4M 547500 |
| Rating, revenue $10,000,000 | GL 1460000, Cyber 730000 |
| Rating, revenue $300,000 | GL rated 43800 → minimum 100000, Cyber rated 21900 → minimum 75000 |
 
---
 
## Integrations
 
**Two external sandboxes count for the trial: Stripe and Mailtrap.** OpenRouter is extra.
 
### Stripe (test mode)
- Keys come from a **blank** Stripe sandbox set to United States (Stripe is invite-only in Indonesia; the bank path needs a US account). `stripe get /v1/account` must show `"country": "US"`. Never use live keys. Adaptive Pricing is **on by default** in this sandbox and would charge an Indonesian browser in IDR, so every Checkout Session passes `adaptive_pricing: { enabled: false }` (the ledger is USD cents).
- API `2026-11-18.endive` (stripe-node 23): `payment_method_types` returns a 400. Use `allowed_payment_method_types`.
- Always write our row first (`payments` / `refunds`), then call Stripe with our ID in `metadata`, so a webhook that beats our save can still find the row.
- When Stripe returns the object at once (refund create, bank confirm, seed payment, PaymentIntent cancel), the action applies it with the same apply function the webhook uses. The webhook that follows finds it done: outcome `already_applied`.
- Card: create a `payments` row (`open`), then a Checkout Session: `mode=payment`, `allowed_payment_method_types=['card']`, `adaptive_pricing: { enabled: false }`, `customer`, one line item with inline `price_data` (USD, `unit_amount` = payable cents; no Product/Price objects), `payment_intent_data.metadata.payment_id`. Redirect to `session.url`; it is short-lived, so make a fresh session per click and never store or email it.
- Bank (test): server creates and confirms a PaymentIntent with `allowed_payment_method_types=['us_bank_account']`, `payment_method` = a test token, `mandate_data.customer_acceptance` (`type: 'online'`, request `ip_address` + `user_agent`), `customer`, `metadata.payment_id`. Confirm returns `processing`; success and failure arrive by webhook. Tokens: `pm_usBankAccount_success`, `pm_usBankAccount_processing` (stays pending), `pm_usBankAccount_insufficientFunds` (fails, asynchronously). If confirm returns `requires_action`, stop and tell me (Checkout fallback in SPEC).
- Test cards: `4242 4242 4242 4242` succeeds; `4000 0000 0000 5126` (`pm_card_refundFail`) charge succeeds, its refund starts `succeeded` and turns `failed` a few minutes later. Seed and scenario payments use `pm_card_visa`, confirmed on the server; the disputed scenario and the demo book's disputed policy use `pm_card_createDispute` (succeeds, then Stripe disputes it at once).
- Refund: `POST /v1/refunds` with `payment_intent`, `amount`, `metadata.refund_id`, one call per allocation slice.
- Every POST sends `Idempotency-Key: ${displayId}:${action}:${row uuid}`, e.g. `PAY-000004:create:6c58902e-…` (`idempotencyKey()` in `src/server/integrations/stripe.ts`), with identical parameters on a retry. The UUID is there because display IDs repeat after `db:reset` and between dev and production, which share one Stripe sandbox. A retry after no answer reuses the key; a deliberate new attempt (Refund credit again after a refund failed) is a new row with a new key, because a reused key only returns Stripe's saved first response.
- Webhook events: `checkout.session.completed`, `checkout.session.expired`, `payment_intent.processing`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`, `charge.dispute.closed`. Webhook endpoint on the same API version as the SDK.
- Verify the signature with `stripe.webhooks.constructEvent` on the **raw** body (`await req.text()`). Then retrieve the object fresh from Stripe and apply that, not the event body.
 
### Mailtrap (Email Sandbox)
- Use the official `mailtrap` Node client (6.x) in sandbox mode: `new MailtrapClient({ token: MAILTRAP_API_TOKEN, sandbox: true, sandboxId: MAILTRAP_SANDBOX_ID })` (6.x renamed `testInboxId` to `sandboxId`; use `client.sandbox`, not the deprecated `client.testing`). Then `send({ from, to, subject, text, html, attachments })` with the PDF as an attachment: `filename`, `content` = the PDF `Buffer` (a string must already be base64), `disposition: 'attachment'`. Requests go to `https://sandbox.api.mailtrap.io/api/send/{sandbox_id}`.
- `send()` returns `{ success: true, message_ids: [...] }`; store `message_ids[0]` on `email_messages.mailtrap_message_id`. `from` = `MAILTRAP_FROM_EMAIL` (e.g. `policies@coverline.test`; nothing is delivered).
- Every subject ends with the transaction display ID, e.g. `Your policy was updated [CVL-2027-000001-T2]`, so read-back matching is exact.
- No sandbox webhooks. The broker action `checkEmails` calls `GET https://mailtrap.io/api/sandboxes/{sandbox_id}/messages?search=<transaction display ID>` with plain `fetch` and header `Api-Token` (the SDK's reader needs an account ID and an older path). Match the subject's transaction ID plus `to_email`, mark rows `captured`. Log each read as an `outbound` row in `integration_events`.
- Email statuses: `queued` -> `sent` (Mailtrap accepted) -> `captured` (seen in sandbox), or `failed` with a Resend button.
- **Free plan: 50 emails/month, the sandbox keeps only the newest 10, 1 email per 10 s** (429 or `550` beyond). So: the seed and `createScenarioPolicy` send no email; with `MAILTRAP_API_TOKEN` unset, nothing is sent and the row is `failed` ("Mailtrap not configured"); no automatic retries. A message pushed out of the 10 can't be confirmed and stays `sent`.
 
### Webhook pipeline (Stripe)
1. Verify the Stripe signature. Fail = 400, store nothing.
2. Retrieve the current object (PaymentIntent, Checkout Session or Refund) from Stripe, outside any DB transaction.
3. One DB transaction: insert the `integration_events` row (on conflict `(provider, direction, external_id)`: `delivery_count + 1`; if its outcome is anything but `error`, return 200 and stop). Find the payment/refund by Stripe ID, else `metadata`; not in this DB = `ignored_unknown`, 200. Lock its policy row (`select ... for update`). Compare-and-set the status (already in that state = `already_applied`), post the ledger line if due (a unique-index violation = already posted), set the outcome.
4. Payments move forward only (`failed -> succeeded` allowed for the same PaymentIntent; `succeeded` final). Refunds may go `succeeded -> failed` (post `refund_reversal`). Anything that would move backward = `ignored_stale`. Never order by `event.created`.
5. On error: roll back, store the event with outcome `error`, return 500. Stripe's retry processes it again (sandboxes retry only 3 times over a few hours).
 
### Side effects
Emails and Stripe refunds are sent **after** the DB transaction commits, never inside it, and are awaited in the same action (or passed to `after()` from `next/server`). Never leave a promise un-awaited: Vercel can freeze the function after the response. Log every outbound call as an `outbound` row in `integration_events`. PDFs are rendered once and stored in `documents.pdf`; emails attach those bytes and downloads serve them.
 
### OpenRouter (AI helpers, optional)
- `POST https://openrouter.ai/api/v1/chat/completions` from Server Actions only. Key: `OPENROUTER_API_KEY`, model: `OPENROUTER_MODEL`.
- `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`, `provider: { require_parameters: true }`, plugin `response-healing`, temperature 0, 10 s timeout.
- Validate every reply with Zod. Any failure: UI says "AI unavailable, use the form". Everything must work with AI off.
- Email to action: model returns `{ action, coverage, limit, effectiveDate, reason, evidenceQuote, confidence }` (`limit` only for a General Liability limit change). Check the quote is a substring of the note, the coverage exists, the date is in the term and the action is possible on this policy. Then open the normal dialog pre-filled. Never post directly.
- Explain my bill: input is only the statement lines + `calc`. Every dollar amount in the answer must appear in the input, else show the template explanation.
- Log every call in `ai_suggestions`.
 
---
 
## Concurrency and safety
 
Every policy action runs as:
 
```text
db.transaction:
  select policy ... for update
  load state -> plan = engine.planX(state, input)
  if plan.netCents !== input.expectedNetCents -> throw PolicyChangedError ("Policy changed, preview again")
  write transaction row, coverages, ledger lines
after commit:
  send emails, start Stripe refunds
```
 
Preview actions call the same `planX` and write nothing.

Every DB transaction that writes ledger lines locks the policy row first, webhooks included. `cancelPolicy` also compares `expectedRefundCents`.
 
## Conventions
 
- DB: `snake_case`, plural tables. Money `*_cents` (bigint), date-only `*_date` (date), moments `*_at` (timestamptz).
- TS: `camelCase` values, `PascalCase` types and components.
- Display IDs come from Postgres sequences: `CVL-2027-000001`, `CVL-2027-000001-T3`, `L-000006`, `PAY-000001`, `RFD-000001`, `DOC-000001`, `CUS-000001`, `CR-000001`.
- Server Actions return `{ ok: true, data } | { ok: false, error: { code, message } }`. Messages are plain English.
- Named domain errors: `InvalidDateError`, `SameDateError`, `PolicyNotActiveError`, `PendingPaymentError`, `PolicyChangedError`, `InvalidCoverageError`, `AlreadyRenewedError`, `PolicyNotCancelledError`.
- Postgres `bigint` and `sum()` come back as strings unless mapped: Drizzle `bigint(..., { mode: 'number' })`, and cast aggregates `::bigint` before parsing.
- Display-ID sequences never roll back: take the next number only after validation passes.
- Recorded/posted times are always the real `now()`, the seed included. Order timelines and statements by `seq`, never by a date.
- Every customer the broker creates gets a policyholder login (customer email + `Coverline-Demo-2026`), shown after issuing.
 
## UI rules
 
- Broker screens = an internal tool people live in: dense tables, search, one-click actions, always Preview then Confirm for money.
- Policyholder screens = plain sentences, never internal type names.
- Money right-aligned with `tabular-nums`, two decimals, sign on ledger lines. Dates like `Feb 22, 2027`, formatted in UTC (`new Date('2027-02-22')` shows Feb 21 in US time zones otherwise).
- Show effective date and recorded date side by side whenever both exist.
- The policy header shows the policy premium (sum of charges, reversals and return premiums; "Earned premium" once cancelled). No "today" in money code.
- Status = badge with a word, never colour alone. Every table has an empty state; every action has loading and error states.
- Reversed lines stay visible, struck through, with "reversed by L-000005".
 
## How to work in this repo
 
- Follow the phase order in `docs/PROMPTS.md`. Do not start a phase until the previous one passes `typecheck` and `test`.
- Domain first: write the golden-number tests together with the code.
- Small, focused commits. Message style: `feat(engine): planCorrection with reversal lines`.
- I make every commit: propose a conventional message and the file list; never run `git commit` or `git push` yourself.
- If you make a product or money decision the spec does not cover, add a dated entry to `docs/decision-log.md` and tell me in your summary.
- Do not invent API fields for Stripe, Mailtrap or OpenRouter. If unsure, say so and check the docs.
- Never commit secrets. Use `.env.local`; update `.env.example` when you add a variable.
- If this file, `docs/SPEC.md` and a vendor's current docs disagree, the vendor's docs win for API details: say so and propose the fix.
- End every task with: what changed, how you tested it, anything you assumed.
 
## Never do
 
- Use floats for money, or `Math.round` on a dollar float
- Update or delete ledger rows
- Post a ledger line for a pending payment or a pending refund
- Treat a refund's `succeeded` as final, or reuse an idempotency key for a deliberate new attempt
- Refund from the ledger balance alone: subtract refunds still pending
- Call Stripe, Mailtrap or OpenRouter inside a DB transaction
- Leave a promise un-awaited after the response, or re-render an old document from today's data
- Let AI output write to the ledger or skip the preview
- Register webhooks on a Vercel preview URL (previews are behind Vercel login); use the production domain
- Commit `.env*` files other than `.env.example`
- Run `db:reset` against the Neon `production` branch
 
## Definition of done (trial submission)
 
- [ ] Deployed app URL works for both demo roles
- [ ] Demo logins: `broker@coverline.test` / `Coverline-Demo-2026`, `owner@acmerobotics.test` / `Coverline-Demo-2026`
- [ ] Public repo with README (Track 1 at the top) and `docs/decision-log.md`
- [ ] Video up to 5 minutes showing the transaction
- [ ] Sandbox evidence in `docs/evidence/` (Stripe, Mailtrap, integration log export)

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on AustinPardosi/Coverline, used through `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` at the root; decisions in `docs/decision-log.md` (no `docs/adr/`). See `docs/agents/domain.md`.
 