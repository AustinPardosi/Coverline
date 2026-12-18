# Coverline: Corgi work trial spec (Track 1, Policy administration)

2026-12-17 · @Austin

> Exported from the Claude Doc on 2026-12-17, then corrected the same day after checking it against Stripe, Mailtrap, Next.js and Neon docs (see `docs/decision-log.md`). This file is now the source of truth; the Claude Doc is not kept in sync. Updated again on 2026-12-17 after a domain-model review (decision log entries from 19:12; vocabulary in `GLOSSARY.md`).

## Overview

We build **Coverline**, a policy administration platform for Corgi’s Track 1. A broker issues, changes, corrects and cancels a commercial policy. A policyholder pays, follows coverage and reads a statement where every dollar traces back to an action and a Stripe record.

| Rubric item | Points | How Coverline earns them |
|---|---|---|
| Understanding of the financial problem | 30 | Daily pro-rata pricing, append-only ledger, corrections as reverse + re-charge, refunds netted against what was actually paid |
| Working app | 25 | Deployed on Vercel, two demo logins, the whole workflow end to end, the test scenario pre-seeded |
| Sandbox integrations | 20 | Stripe test mode (card and bank payments, refunds, webhooks) and Mailtrap Email Sandbox (policy documents, read back by API) |
| Live debrief | 15 | Preview before every money change, a “Trace this amount” drawer, formulas shown in plain words |
| Engineering judgment | 10 | Pure policy engine with unit tests, idempotent webhooks, database-enforced append-only ledger, dated decision log |

**In scope:** one product (Startup Liability) with a General Liability base and a Cyber add-on, rated on revenue; issue, pay, add or remove coverage, change limits, correct an effective date, cancel (pro-rata or short-rate), refund, reinstate, renew; card disputes; policyholder change requests; reports (earned premium, journal, commissions, Stripe reconciliation); broker and policyholder roles; two AI helpers that fill forms and explain bills but never do money math.

**Out of scope, documented as next steps:** claims, broker commission payouts (the commission report is read-only, at a flat 15%), taxes and fees, installment plans, a state's short-rate table (short-rate here is a flat 90% with a 25% minimum earned premium), one combined balance across several policies (each policy keeps its own balance), ACH returns (a bank payment taken back after it succeeded). Card disputes are in scope: see the ledger table and the webhook events.

## Naming

One name everywhere: **Coverline** (repo `coverline`, Vercel project `coverline`). The insurer in the app is the fictional “Coverline Insurance Co.” and all customer data is made up.

| Thing | Name or format | Example |
|---|---|---|
| Product | Startup Liability (`STARTUP_LIABILITY`) | One product only |
| Coverages | `GL` General Liability, `CYBER` Cyber Liability | GL is required, Cyber is an add-on |
| Policy number | `CVL-<start year>-<6-digit seq>` | CVL-2027-000001 |
| Policy transaction | `<policy number>-T<seq>` | CVL-2027-000001-T3 |
| Transaction types | `new_business`, `renewal`, `add_coverage`, `correct_effective_date`, `change_limit`, `remove_coverage`, `cancellation`, `reinstatement` | UI label: “Endorsement: add coverage” |
| Ledger line | `L-<6-digit seq>` | L-000012 |
| Ledger line types | `premium_charge`, `premium_reversal`, `return_premium`, `payment`, `refund`, `refund_reversal` | `refund_reversal` undoes a refund that Stripe later reports failed |
| Payment | `PAY-<6-digit seq>` | PAY-000004 |
| Refund | `RFD-<6-digit seq>` | RFD-000002 |
| Document | `DOC-<6-digit seq>`, kinds `declarations`, `endorsement`, `cancellation_notice` | DOC-000007 |

**Code conventions**

- Database: `snake_case` tables and columns, plural table names (`policies`, `ledger_entries`).
- TypeScript: `camelCase` variables, `PascalCase` types and components.
- Money columns end in `_cents` and are integers. `$35.00` is stored as `3500`.
- Date-only columns end in `_date` (Postgres `date`). Moments end in `_at` (`timestamptz`).
- Every row has a `uuid` primary key; the human numbers above are separate `display_id` columns.
- UI words: “Amount due” when positive, “Credit” when negative. The policyholder view never shows internal type names, only plain sentences.

## Users and roles

Two roles share one app and one database; the role on the session decides which pages and actions exist.

| Action | Broker | Policyholder |
|---|---|---|
| Create a customer and issue a policy | Yes | No |
| Add coverage, correct an effective date, cancel | Yes, with a preview first | No |
| See all customers and policies | Yes | Only their own |
| Pay the amount due | Can copy a link to the policyholder’s policy page (sign-in required; the Pay button there makes a fresh Checkout Session, because Checkout URLs expire) | Yes (card or bank, test mode) |
| Refund a credit balance | Yes | No |
| Cancel a stuck pending payment | Yes | No |
| Read statement, history, documents | Yes, with Stripe and Mailtrap IDs | Yes, in plain words |
| See the integration log | Yes | No |

**Demo accounts** (printed on the login page and in the README):

- Broker: `broker@coverline.test` / `Coverline-Demo-2026`
- Policyholder: `owner@acmerobotics.test` / `Coverline-Demo-2026` (Acme Robotics Inc.)

The login page has two buttons, “Continue as broker” and “Continue as policyholder”, so reviewers switch roles in one click.

**Seed data:** Acme Robotics with policy CVL-2027-000001 already paid, including a paid Cyber add-on: the exact starting point of the test scenario. The seed script makes real Stripe test payments so every seeded amount has a real Stripe ID behind it. It builds the policy through the same service as the “Demo scenarios” menu (“Paid in full”), at the real time it runs. Six more customers fill the book, each policy left in a different state (amount due after a limit change, unpaid minimum premium, paid, cancelled short-rate and refunded, correction credit, disputed card payment). The seed skips what is already there (the demo users, Acme’s policy, each book customer by email), so it also tops up a database that has data.

**Every new customer gets a login.** When the broker creates a customer, Coverline also creates a policyholder user with the customer’s email and the demo password `Coverline-Demo-2026`, and shows both on the confirmation screen. That is how reviewers run the whole flow on a fresh customer, both roles included. If the email already has a login, issuing is refused (“That email already has a login; use another email”): one customer has one policyholder login and can have several policies, each with its own balance.

**Auth:** email and password checked against a bcrypt hash, a signed cookie session (`iron-session`), and Next.js `proxy.ts` (Next 16 renamed `middleware.ts` to `proxy.ts`; it runs on Node.js) that blocks `/broker/*` for policyholders and `/account/*` for brokers. Proxy is only the first gate: every Server Action and route checks the session again, and a policyholder may only touch policies of their own customer.

## Money rules

Every amount in Coverline comes from one formula, rounded once to the cent and stored as whole cents. All money is USD.

```math
\text{amount} = \mathrm{round}\left(\frac{\text{annual premium} \times \text{covered days}}{\text{term days}}\right)
```

**Rating table (`RATING_V2`, on annual revenue)**

The broker enters the insured's annual revenue when issuing; it is stored on the policy and rates every coverage on it, renewals and later additions included:

```math
\text{annual premium} = \max\left(\text{minimum},\ \mathrm{round}\left(\frac{\text{revenue}}{\$1{,}000} \times \text{rate} \times \text{limit factor}\right)\right)
```

| Coverage | Limit | Rate per $1,000 of revenue | Minimum a year | Acme, $2,500,000 of revenue |
|---|---|---|---|---|
| GL, General Liability | $1M per occurrence, $2M aggregate | $1.46 | $1,000.00 | $3,650.00 ($10.00 a day) |
| CYBER, Cyber Liability | $1M aggregate | $0.73 | $750.00 | $1,825.00 ($5.00 a day) |

A limit change (decision log, 2026-12-18 05:08) can move General Liability to $2M per occurrence, $4M aggregate at a 150% factor: $5,475.00 a year for Acme (`GL_LIMITS`). The rates are chosen so Acme's revenue gives the same numbers as the flat `RATING_V1` table, so every golden number holds (decision log, 2026-12-18 14:35).

The annual premium is copied onto each coverage row when it is created, so a later price change never alters an existing policy.

**Days**

- Start date counts, end date does not. Jan 1 2027 to Jan 1 2028 is 365 days.
- Every term is 12 months. The broker picks the start date; the end date is the same day one year later, shown on the form but not editable. The formula above is only right for 12-month terms (a 6-month term would charge a full year), so the term length is fixed rather than entered.
- Term days are the real days in the term: 365, or 366 when the term includes Feb 29.
- Covered days for a coverage = days from its effective date to the term end (or to the cancel date).
- An effective date must be on or after the term start and before the term end. The same holds for a cancel date; cancelling on the term start returns the whole premium (flat cancellation).

**Rounding**

- Round half up, done in integer cents. No floating point anywhere in money code.
- Issuing a full-term coverage charges exactly the annual premium.
- On cancellation, return premium = original charge minus earned premium, where earned = round(annual premium × used days ÷ term days). This way charged minus returned always equals earned, to the cent.

**Sign convention**

- Positive line = the customer owes more (premium charge, refund sent).
- Negative line = the customer owes less (reversal, return premium, payment received).
- Balance = sum of all lines. Positive = “Amount due”. Negative = “Credit”.

**Payments**

- Only a succeeded payment posts a ledger line. Pending payments show in their own box and are subtracted from “Payable now” so nobody pays twice.
- A failed payment never posts. The attempt stays visible with its reason, and the amount stays due.
- A payment is always for the full payable amount. No partial payments.
- A payment’s amount is fixed when it starts. Paying more than is due (an abandoned Checkout finished later, a payment after a correction lowered the premium or after a cancellation) is allowed: the extra is a credit the broker refunds with “Refund credit”.
- A bank payment that never settles can be cancelled by the broker (“Cancel pending payment”), which cancels the PaymentIntent in Stripe.

**Corrections**

- Never edit or delete a line. A coverage row has exactly one charge: reverse it, replace the coverage row with one carrying the new date, and post the re-rated charge. Correcting the same coverage again works the same way: it reverses the previous correction’s charge.
- Only the Cyber add-on’s effective date can be corrected. GL always starts on the term start; moving it would change the policy start, which is out of scope.
- Adding a coverage that is already live on the policy is refused.
- Allowed only on active policies. Corrections after cancellation are out of scope.
- A credit created by a correction stays on the account. The broker can refund it with one click.

**Cancellation (pro-rata; short-rate when the insured asks)**

- The broker picks who asked. The insurer or broker: pro-rata, no penalty. The insured: short-rate. Each coverage already in force returns 90% of its pro-rata return, but never so much that less than 25% of its charge stays earned (the minimum earned premium). A coverage with no used days returns everything either way, so a flat cancellation is the same under both. Short-rate on Jul 1: GL −$1,656.00, Cyber −$828.00, refund $2,484.00; on Feb 1: GL −$2,737.50 (the minimum), Cyber −$1,530.00.

- The policy is cancelled as soon as the cancellation is recorded, even when the cancel date is later (“Cancelled · effective Jul 1, 2027”), and the refund goes out at once. There is no scheduled state.
- Each coverage returns its unused days. A coverage that starts after the cancel date returns its full charge.
- If the balance turns negative, the cancellation itself refunds the refundable credit (see Refunds) through Stripe.
- Refunds go against the succeeded payment with the largest unrefunded amount first, never more than that amount, one Stripe refund per payment. Payments that are open, pending, failed or canceled are never refunded. Most cancellations need a single refund.
- If the customer still owes earned premium after cancellation, no refund; the remaining amount stays due.

**Refunds**

- A `refund` line posts when Stripe reports the refund `succeeded`.
- `succeeded` is not final for a refund: Stripe can report it `failed` minutes later (test card 4000 0000 0000 5126) or, in live mode, up to about 30 days later. When that happens, a `refund_reversal` line undoes the `refund` line, the credit is back on the policy, and the broker refunds it again with “Refund credit”.
- That new attempt is a new refund row with its own `RFD-` number, so it gets a new idempotency key; reusing the old key would only return Stripe’s saved first response. “Retry refund” is only for a refund whose Stripe call never got an answer: it resends the same request with the same key.
- Refundable credit = credit − refunds still pending. “Refund credit” and cancellation both refund only that, so money already on its way back is never refunded twice.

## Core workflow

The whole workflow runs on one policy, CVL-2027-000001 for Acme Robotics Inc., term Jan 1 2027 to Jan 1 2028 (365 days). These are the numbers the tests and the demo use.

1. **Create the customer.** Broker enters legal name, email, address and industry. Coverline creates the customer and its policyholder login in the same DB transaction as T1. After that commits, it creates the Stripe Customer (Stripe is never called inside a DB transaction) and stores its `cus_` ID; a payment creates it if it is still missing.
2. **Issue the policy (T1, `new_business`).** GL for the full term. Ledger: L-000001 premium charge **+$3,650.00** (365 of 365 days). Coverline makes the declarations PDF and sends it to the Mailtrap sandbox.
3. **Collect the premium.** Policyholder pays $3,650.00 by card (Stripe Checkout) or by bank (Stripe test bank account).
   - Pending: shown in “Pending payments”, balance unchanged.
   - Succeeded: L-000002 payment **−$3,650.00**, balance $0.00.
   - Failed: attempt shown with its reason, $3,650.00 still due.
4. **Add Cyber from Mar 1 (T2, `add_coverage`).** Preview shows $1,825.00 × 306 ÷ 365. Ledger: L-000003 **+$1,530.00**. Endorsement PDF sent. Policyholder pays: L-000004 **−$1,530.00**.
5. **Test scenario: correct Cyber to Feb 22 (T3, `correct_effective_date`), recorded Mar 22.** Preview shows old charge, new charge, net.
   - L-000005 reversal of L-000003: **−$1,530.00**
   - L-000006 corrected charge, 313 days: **+$1,565.00**
   - Net **+$35.00** due (7 days × $5.00). Policyholder pays: L-000007 **−$35.00**.
   - Debrief variant, date moved later to Mar 8: 299 days = $1,495.00, net **−$35.00**, shown as a $35.00 credit the broker can refund.
6. **Cancel on Jul 1 (T4, `cancellation`).** 181 days used, 184 unused.
   - L-000008 GL return premium: $3,650.00 − earned $1,810.00 = **−$1,840.00**
   - L-000009 Cyber return premium: $1,565.00 − earned $645.00 (129 days) = **−$920.00**
   - Balance −$2,760.00, so the cancellation issues one Stripe refund of $2,760.00 against PAY-000001. On success: L-000010 refund **+$2,760.00**, balance $0.00. Cancellation notice PDF sent.
7. **Both roles read the history.** Timeline shows T1 to T4 with effective and recorded dates. The statement shows every line with a running balance, and each line opens its trace.

**Final statement**

| Line | Effective | Recorded | What happened | Amount | Balance |
|---|---|---|---|---|---|
| L-000001 | Jan 1 | Jan 1 | GL premium, 365 days (T1) | +3,650.00 | 3,650.00 |
| L-000002 | Jan 1 | Jan 1 | Payment PAY-000001 | −3,650.00 | 0.00 |
| L-000003 | Mar 1 | Mar 1 | Cyber premium, 306 days (T2) | +1,530.00 | 1,530.00 |
| L-000004 | Mar 1 | Mar 1 | Payment PAY-000002 | −1,530.00 | 0.00 |
| L-000005 | Mar 1 | Mar 22 | Reversal of L-000003 (T3) | −1,530.00 | −1,530.00 |
| L-000006 | Feb 22 | Mar 22 | Cyber premium, 313 days (T3) | +1,565.00 | 35.00 |
| L-000007 | Mar 22 | Mar 22 | Payment PAY-000003 | −35.00 | 0.00 |
| L-000008 | Jul 1 | Jul 1 | GL return premium, 184 days (T4) | −1,840.00 | −1,840.00 |
| L-000009 | Jul 1 | Jul 1 | Cyber return premium, 184 days (T4) | −920.00 | −2,760.00 |
| L-000010 | Jul 1 | Jul 1 | Refund RFD-000001 | +2,760.00 | 0.00 |

Check: charges minus reversals and returns = $2,455.00 = earned premium (GL $1,810.00 + Cyber $645.00).

The Recorded column tells the story’s dates. The app records the real moment of every action, so a live run shows the day it happened; transactions and lines are always ordered by their sequence numbers, never by a date.

## Data model

Fourteen tables in Postgres: the eleven below, `certificates`, and the `ai_suggestions` and `change_requests` tables described in AI features. `coverages`, `payments` and `refunds` hold current state and can change; `ledger_entries` is the money record and the database refuses any update or delete on it.

```sql
create type user_role as enum ('broker','policyholder');
create type policy_status as enum ('active','cancelled');
create type coverage_code as enum ('GL','CYBER');
create type txn_type as enum ('new_business','renewal','add_coverage','correct_effective_date','change_limit','remove_coverage','cancellation','reinstatement');
create type ledger_type as enum ('premium_charge','premium_reversal','return_premium','payment','refund','refund_reversal','dispute','dispute_reversal');
create type payment_status as enum ('open','pending','succeeded','failed','canceled');
create type payment_method as enum ('card','us_bank_account');
create type refund_status as enum ('pending','succeeded','failed','canceled');
create type doc_kind as enum ('declarations','endorsement','cancellation_notice');
create type email_status as enum ('queued','sent','captured','failed');
create type provider as enum ('stripe','mailtrap','openrouter');
create type direction as enum ('inbound','outbound');
create type event_outcome as enum ('processed','already_applied','ignored_type','ignored_unknown','ignored_stale','error');
-- already_applied: the record was already in the state this event describes (an action applied Stripe’s response first)
-- ignored_unknown: the event names a payment or refund this database does not have (e.g. from a local run)
-- ignored_stale: the record had already moved past the state this event describes
-- duplicates are not a separate outcome: they increase delivery_count on the original row

create table customers (
  id uuid primary key default gen_random_uuid(),
  display_id text unique not null,              -- CUS-000001
  legal_name text not null,
  email text not null,
  address_line1 text, city text, state text, postal_code text,
  industry text,
  stripe_customer_id text unique,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  password_hash text not null,
  role user_role not null,
  customer_id uuid references customers(id),    -- policyholders only
  name text not null,
  created_at timestamptz not null default now()
);

create table policies (
  id uuid primary key default gen_random_uuid(),
  policy_number text unique not null,           -- CVL-2027-000001
  customer_id uuid not null references customers(id),
  product_code text not null default 'STARTUP_LIABILITY',
  status policy_status not null default 'active',
  term_start_date date not null,
  term_end_date date not null,                  -- exclusive
  term_days int not null,
  annual_revenue_cents bigint not null check (annual_revenue_cents > 0), -- the rating basis (RATING_V2)
  cancel_effective_date date,
  renewal_of_policy_id uuid unique references policies(id), -- the policy this one renews; unique = renewed once
  created_at timestamptz not null default now(),
  check (term_end_date > term_start_date)
);

create table policy_transactions (
  id uuid primary key default gen_random_uuid(),
  display_id text unique not null,              -- CVL-2027-000001-T3
  policy_id uuid not null references policies(id),
  seq int not null,
  type txn_type not null,
  effective_date date not null,
  recorded_at timestamptz not null default now(),
  actor_user_id uuid references users(id),
  corrects_transaction_id uuid references policy_transactions(id),
  reason text,
  input jsonb not null,                         -- exactly what the broker entered
  unique (policy_id, seq)
);

create table coverages (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references policies(id),
  code coverage_code not null,
  limit_label text not null,
  annual_premium_cents bigint not null,
  rating_version text not null,                 -- RATING_V2 (RATING_V1 on rows issued before it)
  effective_date date not null,
  end_date date not null,                       -- exclusive: term end or cancel date
  created_by_transaction_id uuid not null references policy_transactions(id),
  superseded_by_transaction_id uuid references policy_transactions(id)
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  display_id text unique not null,              -- PAY-000001
  policy_id uuid not null references policies(id),
  amount_cents bigint not null check (amount_cents > 0),
  method payment_method,
  status payment_status not null default 'open',
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id text unique,
  failure_code text, failure_message text,
  stripe_dispute_id text unique, dispute_status text, dispute_reason text, -- a card dispute, as Stripe last reported it
  refundable boolean not null default true,     -- the dispute's is_charge_refundable
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table refunds (
  id uuid primary key default gen_random_uuid(),
  display_id text unique not null,              -- RFD-000001
  policy_id uuid not null references policies(id),
  payment_id uuid not null references payments(id),
  transaction_id uuid references policy_transactions(id), -- the cancellation; null for a credit refund
  amount_cents bigint not null check (amount_cents > 0),
  status refund_status not null default 'pending',
  stripe_refund_id text unique,
  failure_reason text,
  requested_by_user_id uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table ledger_entries (
  id uuid primary key default gen_random_uuid(),
  seq bigserial unique,                         -- global posting order
  display_id text unique not null,              -- L-000006
  policy_id uuid not null references policies(id),
  type ledger_type not null,
  amount_cents bigint not null check (amount_cents <> 0),
  effective_date date not null,
  posted_at timestamptz not null default now(),
  transaction_id uuid references policy_transactions(id),
  coverage_id uuid references coverages(id),
  payment_id uuid references payments(id),
  refund_id uuid references refunds(id),
  reverses_entry_id uuid unique references ledger_entries(id), -- a line can be reversed once
  calc jsonb,                                   -- {annualPremiumCents, coveredDays, termDays, from, to}
  description text not null,
  check (
    (type in ('premium_charge','return_premium') and transaction_id is not null and coverage_id is not null)
    or (type = 'premium_reversal' and transaction_id is not null and coverage_id is not null and reverses_entry_id is not null)
    or (type = 'payment' and payment_id is not null)
    or (type = 'refund' and refund_id is not null)
    or (type = 'refund_reversal' and refund_id is not null and reverses_entry_id is not null)
    or (type = 'dispute' and payment_id is not null)
    or (type = 'dispute_reversal' and payment_id is not null and reverses_entry_id is not null)
  )
);
create unique index one_line_per_payment on ledger_entries(payment_id) where type = 'payment';
create unique index one_line_per_refund on ledger_entries(refund_id) where type = 'refund';
create unique index one_reversal_per_refund on ledger_entries(refund_id) where type = 'refund_reversal';
create unique index one_line_per_payment_and_type on ledger_entries(payment_id, type); -- one dispute and one dispute reversal per payment
create unique index one_charge_per_coverage on ledger_entries(coverage_id) where type = 'premium_charge';  -- a coverage row has exactly one charge
create unique index one_return_per_coverage on ledger_entries(coverage_id) where type = 'return_premium';

create function forbid_ledger_change() returns trigger as $$
begin raise exception 'ledger_entries is append-only'; end $$ language plpgsql;
create trigger ledger_append_only before update or delete on ledger_entries
  for each row execute function forbid_ledger_change();

create table documents (
  id uuid primary key default gen_random_uuid(),
  display_id text unique not null,              -- DOC-000001
  policy_id uuid not null references policies(id),
  transaction_id uuid not null references policy_transactions(id),
  kind doc_kind not null,
  file_name text not null,
  pdf bytea not null,                           -- rendered once at the transaction; downloads serve these bytes
  created_at timestamptz not null default now()
);

create table email_messages (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references policies(id),
  document_id uuid references documents(id),
  to_email text not null,
  subject text not null,
  status email_status not null default 'queued',
  mailtrap_message_id text unique,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table integration_events (
  id uuid primary key default gen_random_uuid(),
  provider provider not null,
  direction direction not null,
  external_id text not null,                    -- Stripe evt_ id, Mailtrap message ID, or a read-back key
  type text not null,                           -- payment_intent.succeeded, POST /send, GET /messages
  payload jsonb not null,
  received_at timestamptz not null default now(),
  delivery_count int not null default 1,        -- above 1 = the same event arrived again; shown as "duplicates ignored: n"
  last_received_at timestamptz not null default now(),
  outcome event_outcome,
  error text,
  payment_id uuid references payments(id),
  refund_id uuid references refunds(id),
  email_id uuid references email_messages(id),
  unique (provider, direction, external_id)
);

create view policy_balances as
  select policy_id, sum(amount_cents)::bigint as balance_cents   -- sum(bigint) is numeric; the driver would return a string
  from ledger_entries group by policy_id;
```

**Why these constraints matter in the debrief**

- The trigger makes “we never edit money” a database fact, not a promise.
- The partial unique indexes mean a payment or refund can post to the ledger only once, a failed refund can be undone only once, and a coverage row gets at most one charge and one return premium, even if Stripe sends the same webhook twice. A unique violation on them means “already posted”, not an error.
- `reverses_entry_id` is unique, so the same charge can never be reversed twice.
- `display_id` values come from one Postgres sequence per prefix (`policy_number_seq`, `ledger_seq`, `payment_seq`, `refund_seq`, `document_seq`, `customer_seq`). Sequences never roll back, so take numbers only after validation passes, or refused actions leave gaps.
- Postgres `bigint` columns and `sum()` come back from the driver as strings unless mapped: use Drizzle `bigint(..., { mode: 'number' })` and cast aggregates to `::bigint` before parsing.
- `recorded_at` and `posted_at` are always the real moment (`now()`), the seed included. Timeline and statement are ordered by `policy_transactions.seq` and `ledger_entries.seq`, never by a date: an effective date can be earlier or later than when it was recorded.

## Policy engine

All money logic lives in pure functions under `src/domain/` that take the current policy state and return a plan. They never touch the database or Stripe. Services then write a plan inside one database transaction. Preview and confirm call the same functions, so the broker sees exactly what will be posted.

```ts
// src/domain/types.ts
type Cents = number;            // integer only
type IsoDate = string;          // 'YYYY-MM-DD'

interface PolicyState {
  policy: { id: string; status: 'active' | 'cancelled'; termStart: IsoDate; termEnd: IsoDate; termDays: number };
  coverages: Coverage[];        // live ones only (superseded_by is null)
  entries: LedgerEntry[];       // every line, in posting order
  payments: Payment[];
  refunds: Refund[];
}

interface PlannedEntry {
  type: 'premium_charge' | 'premium_reversal' | 'return_premium';
  amountCents: Cents;
  effectiveDate: IsoDate;
  coverageRef: string;          // existing coverage id, or a new coverage's ref ('new:GL', 'new:CYBER')
  reversesEntryId?: string;
  calc: { annualPremiumCents: Cents; coveredDays: number; termDays: number; from: IsoDate; to: IsoDate; chargedCents?: Cents };
                                // return premium: coveredDays = used days, amount = -(chargedCents - proRata(...))
  description: string;          // 'Cyber Liability premium, Feb 22 2027 to Jan 1 2028 (313 days)'
}

// src/domain/money.ts, dates.ts, rating.ts
proRata(annualCents: Cents, days: number, termDays: number): Cents   // round half up, integers only
daysBetween(from: IsoDate, to: IsoDate): number                       // UTC, end exclusive
termEnd(start: IsoDate): IsoDate                                      // same day next year; Feb 29 -> Mar 1
rate(code: 'GL' | 'CYBER', revenueCents: Cents, limit?: '1M/2M' | '2M/4M'): { ratedCents; minimumCents; annualCents; ... } // RATING_V2

// src/domain/engine.ts
planIssue(input: { termStart: IsoDate; includeCyber: boolean; annualRevenueCents: Cents }): Plan & { termEnd: IsoDate; termDays: number }
planAddCoverage(s: PolicyState, input: { code: 'CYBER'; effectiveDate: IsoDate }): Plan
planCorrection(s: PolicyState, input: { coverageId: string; newEffectiveDate: IsoDate }): Plan
planLimitChange(s: PolicyState, input: { limit: '1M/2M' | '2M/4M'; effectiveDate: IsoDate }): Plan
planRemoveCoverage(s: PolicyState, input: { code: 'CYBER'; effectiveDate: IsoDate }): Plan
planRenewal(s: PolicyState): Plan & { termStart: IsoDate; termEnd: IsoDate; termDays: number }
planCancellation(s: PolicyState, input: { cancelDate: IsoDate; basis?: 'pro_rata' | 'short_rate' }): Plan & { refundCents: Cents }
planReinstatement(s: PolicyState): Plan                              // reverses the cancellation's return premiums, re-bills
planRefundAllocation(s: PolicyState, amountCents: Cents): { paymentId: string; amountCents: Cents }[]
refundableCreditCents(s: PolicyState): Cents                         // credit - pending refunds, never below 0
buildStatement(entries: LedgerEntry[]): StatementRow[]               // adds running balance and reversed-by

interface Plan { entries: PlannedEntry[]; newCoverages: NewCoverage[]; supersedeCoverageIds: string[]; netCents: Cents }
```

**Correction algorithm** (`planCorrection`)

1. Reject unless the policy is active (`PolicyNotActiveError`), the coverage is Cyber (`InvalidCoverageError`), the new date is inside the term (`InvalidDateError`), and it differs from the current date (`SameDateError`).
2. Find the coverage’s charge: its one `premium_charge` line (a coverage row never has more than one).
3. Plan a `premium_reversal` of the negative amount, with `reversesEntryId` set and the original effective date.
4. Plan a new coverage row with the new effective date, and supersede the old row.
5. Plan one `premium_charge` = proRata(annual, days(newDate, coverage end), termDays).
6. `netCents` = new charge + reversals. Positive means more due; negative means a credit.

**Cancellation algorithm** (`planCancellation`)

1. Reject if any payment is `pending` (`PendingPaymentError`, “Wait for PAY-x to settle”); keeps refund math simple. Reject a cancel date outside the term (`InvalidDateError`); the term start itself is allowed and returns everything.
2. For each live coverage: charged = its one charge; used days = days(coverage start, min(cancel date, coverage end)), floored at 0; earned = proRata(annual, used days, termDays).
3. Plan `return_premium` = −(charged − earned) when not zero.
4. Set the policy to `cancelled` (at once, whatever the cancel date), store the cancel date, set each coverage’s end date to the cancel date.
5. `refundCents` = the refundable credit after the return premiums: max(0, −(balance after the return premiums) − pending refunds).

**Refund allocation** (`planRefundAllocation`)

Only `succeeded` payments can be refunded. Refundable per payment = amount − sum of its refunds that are pending or succeeded (failed refunds do not count). Take the largest refundable payment first until the amount is covered. Each slice becomes one `refunds` row and one Stripe refund. `refundCredit` refunds the refundable credit (credit − pending refunds) the same way; with nothing refundable it does nothing.

`planAddCoverage` rejects a coverage that is already live (`InvalidCoverageError`) and a date outside the term (`InvalidDateError`).

**Posting rules**

| Event | Ledger line | When |
|---|---|---|
| Issue, add coverage, correction | Planned lines from the engine | Immediately, in the action’s DB transaction |
| Payment succeeded | `payment`, −amount | Webhook, once the PaymentIntent retrieved from Stripe is `succeeded` |
| Payment failed or canceled | None | Payment row updated only |
| Refund succeeded | `refund`, +amount | Webhook, once the Refund retrieved from Stripe is `succeeded` |
| Refund failed before it succeeded | None | Refund row → `failed`, credit stays, broker refunds it again with “Refund credit” |
| Refund failed after it succeeded | `refund_reversal`, −amount, `reverses_entry_id` = the refund line | Webhook (`refund.failed` or `refund.updated`), once the Refund is `failed`; the credit is back and the broker refunds it again with “Refund credit” |
| Card dispute, funds withdrawn | `dispute`, +amount withdrawn, `payment_id` = the disputed payment | Webhook (any `charge.dispute.*`), once the Dispute retrieved from Stripe has a withdrawal in its `balance_transactions`; the payment is due again. An inquiry withdraws nothing and posts nothing |
| Card dispute won | `dispute_reversal`, −the dispute line, `reverses_entry_id` = the dispute line | Webhook, once the Dispute has a reinstatement in its `balance_transactions`; the payment counts again |

**Safety rails**

- Every DB transaction that writes ledger lines locks the policy row first (`select … for update`), webhooks included, so two clicks cannot post twice and a payment cannot land unseen during a cancellation.
- Confirm sends the `netCents` the broker saw (cancellation also sends its `refundCents`). The server re-plans; if a number changed, it refuses with “Policy changed, preview again”.
- Payments and refunds are applied by one function from two places: the action applies the object Stripe returns at once (a refund that comes back `succeeded`, a bank confirm that returns `processing`, the seed’s card payment), and the webhook applies the object it retrieves fresh. Whichever comes second finds the work done (`already_applied`).
- Every planned line carries `calc` and a plain-English `description`. The trace drawer reads straight from them.

## External integrations

Coverline connects **two external services, both in sandbox mode**: Stripe for money and Mailtrap Email Sandbox for policy documents. Hosting (Vercel), the database (Neon) and GitHub are infrastructure and are not counted as integrations.

| Service | Sandbox | What it does in Coverline | Status in README |
|---|---|---|---|
| Stripe | Test mode keys (`sk_test_`) in a US sandbox | Customers, card payments (Checkout), bank payments (PaymentIntents), refunds, webhooks | Live sandbox |
| Mailtrap | Email Sandbox (captures every email in a test inbox, no domain needed) | Sends declarations, endorsement and cancellation PDFs; reads the sandbox back by API to confirm each one landed | Live sandbox |
| Rating engine | None, in-app `RATING_V2` | Annual prices from revenue | Simulated |
| PDF generation | None, in-app `@react-pdf/renderer` | Declarations, endorsement, cancellation notice | In-app |
| Underwriting | None | Every application is auto-approved | Simulated |
| OpenRouter | None, real API (free model if one supports structured outputs, else a few cents) | AI helpers: Email to action, Explain my bill | Optional extra |

### Stripe

**Setup (20 minutes)**

1. Create a Stripe account with your real details and never activate it. Then create a **blank** sandbox (“Copy live account to sandbox” off; the country can only be chosen on a blank sandbox) and set its country to United States in the sandbox’s Business settings → Account details: Stripe is invite-only in Indonesia, and the bank path needs a US account. Check it: `stripe get /v1/account` must show `"country": "US"`. From that sandbox, copy the `sk_test_` key.
2. Turn on Cards and ACH Direct Debit under payment methods. Adaptive Pricing lets customers pay in their own currency, and the ledger is USD cents. It is on by default (checked 2026-12-17: a new session reported `adaptive_pricing.enabled: true`), so every Checkout Session turns it off with `adaptive_pricing: { enabled: false }`; turning it off in the Dashboard too is optional.
3. Add a webhook endpoint `https://<app>.vercel.app/api/webhooks/stripe` with the events below, on the same API version the `stripe` SDK pins (`2026-11-18.endive` for stripe-node 23); copy its signing secret.
4. Locally: `npm run stripe:listen`, which runs `stripe listen --events <the nine events below> --forward-to localhost:3000/api/webhooks/stripe` (Stripe CLI 1.56 refuses `listen` without `--events`). Stripe sends every sandbox event to both `stripe listen` and the production endpoint, so each side sees events for payments it does not have (`ignored_unknown`).

**API version notes (stripe-node 23, API `2026-11-18.endive`)**

- `payment_method_types` is gone: passing it returns a 400 (`payment_method_types_no_longer_supported`). Use `allowed_payment_method_types`.
- Without `allowed_payment_method_types`, Checkout offers every method enabled in the Dashboard.

**How each payment path works**

- Every path first writes its own row (`payments` or `refunds`, with its display ID) and only then calls Stripe, putting that row’s ID in the Stripe object’s `metadata`. A webhook can arrive before Coverline saves the Stripe ID, so lookups go by Stripe ID, else by `metadata`.
- **Card:** Coverline creates a `payments` row (`open`), then a Checkout Session: `mode=payment`, `allowed_payment_method_types=['card']`, `adaptive_pricing: { enabled: false }`, `customer`, one line item with inline `price_data` (USD, `unit_amount` = the payable cents, `product_data.name` = “Premium for CVL-2027-000001”; no Product or Price objects), and `payment_intent_data.metadata.payment_id`. The Server Action redirects the browser to the session URL. That URL is short-lived, so it is made fresh on every click and never stored or emailed. `session.payment_intent` stays null until the customer submits; the PaymentIntent’s metadata carries `payment_id`. Webhooks move the row to `succeeded` or `failed`.
- **Bank (test):** a “Pay by bank” button with a test outcome picker. The server creates and confirms a PaymentIntent with `allowed_payment_method_types=['us_bank_account']`, `payment_method` = one of Stripe’s test bank tokens, `mandate_data.customer_acceptance` (`type: 'online'`, with the request’s `ip_address` and `user_agent`), `customer` and `metadata.payment_id`. Confirm returns `processing`; success and failure (including insufficient funds) both arrive later by webhook. This gives a real pending state without building a bank-linking UI. **Test this path in hour 1:** Stripe’s ACH docs say test accounts must be verified before payments complete and do not say whether these tokens skip that, so confirm might return `requires_action`. If it does, or the path fights you, use Checkout with `allowed_payment_method_types=['us_bank_account']` instead. Checked 2026-12-17 on the Coverline-US sandbox (API `2026-11-18.endive`): a server-confirmed `pm_usBankAccount_processing` PaymentIntent with `allowed_payment_method_types` and online `mandate_data` returned `processing`, and it can be canceled.
- **Refund:** `POST /v1/refunds` with `payment_intent`, `amount` and `metadata.refund_id`, one call per allocation slice.
- **Cancel a pending payment:** `POST /v1/payment_intents/:id/cancel` for a bank payment stuck in `processing`, then the returned PaymentIntent is applied (`canceled`).

**Test inputs** ([Stripe ACH test accounts](https://docs.stripe.com/payments/ach-direct-debit/set-up-payment.md?payment-ui=direct-api))

| Outcome to show | Input |
|---|---|
| Card payment succeeds | 4242 4242 4242 4242, any future date, any CVC |
| Card refund fails later | 4000 0000 0000 5126 (`pm_card_refundFail` server-side): the refund starts `succeeded`, then a few minutes later turns `failed` and sends `refund.failed` |
| Card payment disputed | 4000 0000 0000 0259 (`pm_card_createDispute` server-side, the “Card payment disputed” demo scenario): the payment succeeds and Stripe opens a fraudulent dispute at once. Evidence text `winning_evidence` wins it, `losing_evidence` loses it ([Stripe testing: disputes](https://docs.stripe.com/testing#disputes)) |
| Bank payment succeeds | `pm_usBankAccount_success` (`processing`, then `succeeded` by webhook) |
| Bank payment stays pending | `pm_usBankAccount_processing` (stays processing indefinitely) |
| Bank payment fails | `pm_usBankAccount_insufficientFunds` (`processing`, then `payment_intent.payment_failed`) |

Stripe does not document how long `pm_usBankAccount_success` stays `processing` in test mode, so `pm_usBankAccount_processing` is the reliable way to show “pending” on camera.

**Webhook events and what Coverline does**

| Stripe event | Coverline action |
|---|---|
| `checkout.session.completed` | Save the PaymentIntent ID on the payment row |
| `checkout.session.expired` | Payment → `canceled` |
| `payment_intent.processing` | Payment → `pending` |
| `payment_intent.succeeded` | Payment → `succeeded`, post the `payment` ledger line, same DB transaction |
| `payment_intent.payment_failed` | Payment → `failed` with Stripe’s code and message; a later success on the same PaymentIntent still wins |
| `payment_intent.canceled` | Payment → `canceled` (the broker cancelled a pending bank payment) |
| `refund.created` / `refund.updated` / `refund.failed` | Refund status follows the Refund retrieved from Stripe. `succeeded` → post the `refund` line. `failed` → if a `refund` line exists, post a `refund_reversal`; either way the credit is back and the broker sees Stripe’s `failure_reason` and “Refund credit” |
| `charge.dispute.created` / `funds_withdrawn` / `funds_reinstated` / `closed` | The payment records the Dispute retrieved from Stripe (ID, status, reason, `is_charge_refundable`). Funds withdrawn in its `balance_transactions` → post the `dispute` line; funds reinstated → post the `dispute_reversal`. Derived from Stripe’s current state, so any order converges. One dispute per payment; a second is an `error` for a person to handle |

The `refund.created`, `refund.updated` and `refund.failed` events cover every refund type since API version 2024-10-28 ([Stripe changelog](https://docs.stripe.com/changelog/acacia/2024-10-28/refund-webhook-update)).

**How every event is applied**

- The handler retrieves the current object from Stripe by its ID (PaymentIntent, Checkout Session, Refund or Dispute) before opening the DB transaction, and applies that object, not the event body. A late or repeated event then cannot leave stale state.
- Status changes are compare-and-set on the current status, so an older event cannot overwrite a newer state. Never order events by `event.created`: it has one-second resolution.
- Amounts must match the stored row; a mismatch is an `error`, not a silent fix.
- An action that gets a Stripe object back directly applies it with the same function; an event that then finds the record already in its state is `already_applied`.

**Idempotency, both directions**

- Outbound: every Stripe POST sends an `Idempotency-Key` built from our own row, for example `PAY-000004:create:<payment uuid>` or `RFD-000001:create:<refund uuid>`, and resends exactly the same parameters on a retry. The display ID keeps it readable; the UUID keeps it unique, because display IDs repeat after `db:reset` and between dev and production, which share one Stripe sandbox. A retried click never makes a second charge or refund. A deliberate new attempt (refunding a credit again after a refund failed) is a new row with a new ID, because a reused key only returns Stripe’s saved first response.
- Inbound: the `integration_events` row (`unique(provider, direction, external_id)` = the `evt_` ID) is inserted **in the same DB transaction that applies the event**. If the row already exists with an outcome other than `error`, it was handled: increase `delivery_count`, return 200, change nothing. A row left at `error` is processed again on the next delivery, which is what Stripe’s retry is for (sandboxes retry only 3 times over a few hours; use `stripe events resend` after that). The ledger’s partial unique indexes are the second guard.
- To demo it: resend an event from the Stripe dashboard, or press “Replay” on a row of Coverline’s integration log. The row shows “duplicates ignored: 1” and the balance does not move.

### Mailtrap Email Sandbox

Mailtrap replaces Postmark because Postmark needs a sender domain you own and reviews sign-ups by hand; a Mailtrap sandbox needs no domain or DNS ([Mailtrap Email Sandbox](https://mailtrap.io/email-sandbox.md)).

**Setup (10 minutes)**

1. Create a free Mailtrap account and open Email Sandbox.
2. Copy the sandbox ID from the sandbox’s URL.
3. Create an API token under Settings → API Tokens with access to that sandbox ([Mailtrap sandbox API](https://docs.mailtrap.io/email-sandbox/setup/sandbox-api-integration)).
4. Send one test email from `policies@coverline.test` first: Mailtrap needs no domain verification, but its docs say nothing about `.test` senders.

**Free plan limits (checked 2026-12-17) and the email budget**

- 50 emails a month; 1 sandbox that keeps only the newest 10 messages (older ones are pushed out); 1 email per 10 seconds (more are rejected with 429 or `550 too many emails per second`); 5 MB per email including attachments.
- Coverline sends one email per broker action, about four per policy, so the month covers roughly a dozen full runs. To keep them for the build, the video and the reviewers:
  - The seed and the demo scenarios create documents but send no email.
  - With `MAILTRAP_API_TOKEN` unset (leave it unset in `.env.local` unless you are testing email), nothing is sent and the email row shows `failed` with “Mailtrap not configured” and a Resend button.
  - A rejected send (429/550) leaves the row `failed` with Resend; nothing retries automatically.
  - Take the Mailtrap evidence screenshots as soon as the four emails of one policy land.

**Sending**

Use the official `mailtrap` Node client (6.x) in sandbox mode: `new MailtrapClient({ token, sandbox: true, sandboxId })` (6.x renamed `testInboxId` to `sandboxId`; no account ID is needed to send), then `send()` with `from`, `to`, `subject`, `text`, `html` and an `attachments` entry holding the PDF: `filename`, `content` = the PDF `Buffer` (a string must already be base64), `disposition: 'attachment'` ([Mailtrap Node client](https://github.com/railsware/mailtrap-nodejs)). Requests go to `https://sandbox.api.mailtrap.io/api/send/{sandbox_id}`. `send()` returns `{ success: true, message_ids: [...] }`, one ID per recipient; store `message_ids[0]` on `email_messages`. `from` can be any address, such as `policies@coverline.test`, since nothing is delivered.

Every subject ends with the transaction ID, for example “Your policy was updated [CVL-2027-000001-T2]”, so matching on read-back is exact.

**When Coverline sends**

| Trigger | Email | Attachment |
|---|---|---|
| T1 issue | “Your policy CVL-2027-000001 is active” | Declarations PDF |
| T2 add coverage | “Your policy was updated” | Endorsement PDF |
| T3 correction | “A correction to your policy” | Endorsement PDF showing old and new dates |
| T4 cancellation | “Your policy was cancelled” | Cancellation notice with refund amount |

**Read-back instead of webhooks:** Mailtrap’s docs describe no sandbox webhooks, so Coverline confirms capture itself. A broker “Check emails” action calls `GET https://mailtrap.io/api/sandboxes/{sandbox_id}/messages?search=<transaction display ID>` with an `Api-Token` header, using plain `fetch` (the SDK’s message reader needs an account ID and calls an older path). Each message has `subject`, `to_email` and `sent_at`; Coverline matches the subject’s transaction ID and the recipient and marks the email `captured`. A message already pushed out of the 10 the free sandbox keeps cannot be found; its row stays `sent`. Each read is logged as an `outbound` row in `integration_events`.

Email statuses: `queued` → `sent` (Mailtrap accepted it) → `captured` (seen in the sandbox), or `failed` with a Resend button.

### AI

OpenRouter powers the AI helpers in the next section. It is not a sandbox integration and does not count toward the 20 points.

### Evidence to capture for submission

- Stripe dashboard: the customer, each payment (succeeded, pending, failed), the refund, and the webhook endpoint’s event log.
- Mailtrap: the sandbox inbox showing the four messages with their PDFs attached, plus the read-back rows in the integration log.
- Coverline’s own integration log page, including one row with “duplicates ignored: 1”.

## AI features (OpenRouter)

Two small AI helpers make Coverline AI-native without letting a model touch money: the model reads text and fills a form, the engine calculates, a person confirms. Every flow still works with AI switched off.

| Feature | Who | What it does | Guardrail |
|---|---|---|---|
| Email to action | Broker | Paste a note (“Acme says Cyber actually started Feb 22, see signed app”). The model proposes an action and its fields, plus the exact words it relied on. Coverline opens the normal dialog pre-filled and runs the engine preview. | JSON schema + Zod; coverage must exist; date must be inside the term; the quote must appear in the note; the broker still clicks Preview and Confirm |
| Explain my bill | Policyholder | One button on the statement. The model writes 3 to 5 plain sentences on why the balance is what it is. | Gets only the statement lines and their `calc`. Every dollar amount in the answer must appear in that input, or Coverline shows a template explanation instead |
| New policy intake (stretch) | Broker | Paste an application email; fills the customer form (legal name, email, address, industry, start date). | Fields stay editable; nothing is saved until submit |

**The call**

- `POST https://openrouter.ai/api/v1/chat/completions` from a Server Action only. The key never reaches the browser.
- `response_format: {type: "json_schema", json_schema: {name, strict: true, schema}}`, `provider: {require_parameters: true}` so the request only goes to endpoints that support the schema, and the `response-healing` plugin for broken JSON ([OpenRouter structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs)).
- Pick a model whose OpenRouter page lists `structured_outputs`, preferably a free one: the brief says the trial should be possible without spending money. If no free model works, say in the README that this optional helper costs a few cents. Keep it in `OPENROUTER_MODEL` so you can swap it in seconds. Temperature 0, 10-second timeout.
- Still validate every reply with Zod. On any failure the UI says “AI unavailable, use the form”.

**Email to action schema**

```json
{
  "action": "add_coverage | correct_effective_date | change_limit | remove_coverage | cancel_policy | none",
  "coverage": "GL | CYBER | null",
  "limit": "1M/2M | 2M/4M | null",
  "effectiveDate": "YYYY-MM-DD or null",
  "reason": "short reason for the timeline",
  "evidenceQuote": "exact words copied from the note",
  "confidence": "high | medium | low"
}
```

The prompt gets the policy term, the live coverages with their limits and dates and today’s date, and is told: “You draft actions for a broker. You never calculate amounts.” `none` or `low` confidence shows “Couldn’t tell what to do” next to the note.

**Logging (twelfth table)**

```sql
create table ai_suggestions (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid references policies(id),
  user_id uuid references users(id),
  kind text not null,                -- email_to_action, explain_bill, intake
  input_text text not null,
  output jsonb,
  model text not null,
  latency_ms int,
  status text not null,              -- suggested, accepted, edited, rejected, failed
  transaction_id uuid references policy_transactions(id), -- set when the broker confirms
  change_request_id uuid references change_requests(id),  -- set when the note came from a change request
  created_at timestamptz not null default now()
);
```

The timeline shows “AI suggested, broker confirmed” on any transaction that started from a suggestion, so a reviewer always knows where a change came from.

**Change requests**

The policyholder writes what they want changed on their policy page. The broker sees open requests oldest first on `/broker` and on the policy page. “Use in Email to action” puts the request's words in the note; the suggestion carries the request's ID, and confirming the transaction closes the request as done with that transaction. The broker can also close a request by hand: “Mark done” (note optional) or “Decline” (note required, because the policyholder reads it). A request moves no money.

```sql
create table change_requests (
  id uuid primary key default gen_random_uuid(),
  display_id text unique not null,                  -- CR-000001
  policy_id uuid not null references policies(id),
  requested_by_user_id uuid not null references users(id),
  message text not null,
  status change_request_status not null default 'open',  -- open, done, declined
  transaction_id uuid references policy_transactions(id), -- the change, when Email to action made it
  broker_note text,
  resolved_by_user_id uuid references users(id),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
```

**Budget and place in the demo:** 2 hours, only after the scenario checkpoint at hour 15. In the video, run the test scenario through Email to action; in the debrief, the manual dialog handles any date they choose. AI does not count toward the 20 sandbox points, but it shows the two things the job post asks for: using AI to move faster and deleting manual work.

## Architecture and stack

One Next.js app on Vercel talks to one Neon Postgres database and two sandboxes. Everything costs $0 except, possibly, the optional OpenRouter helpers.

```text
 Browser (broker / policyholder)
        │ Server Actions, PDF route
        ▼
 Next.js on Vercel ── Services ──► Policy engine (pure, src/domain)
        │                │
        │                ├──► Neon Postgres (one transaction per action)
        │                ├──► Stripe (after commit)      ◄ - - webhooks (verified, de-duplicated)
        │                └──► Mailtrap sandbox (after commit; read back by API, no webhooks)
```

User actions and webhooks both go through Services. Services lock the policy, get a plan from the engine and write it in one transaction. Stripe reports back through verified, de-duplicated webhooks (dashed). Mailtrap has no sandbox webhooks, so Services read the sandbox back to confirm each email landed.

| Layer | Choice | Note |
|---|---|---|
| Framework | Next.js 16 (App Router) + TypeScript | Server Actions for broker and policyholder actions; route handlers for webhooks and PDFs. Next 16: `proxy.ts` instead of `middleware.ts`, `await cookies()` / `await headers()`, no `next lint` |
| UI | Tailwind + shadcn/ui | Tables, dialogs, drawer, badges |
| Database | Neon Postgres (free plan) | Wakes on the first request after idling, so reviewers can open it weeks later |
| ORM | Drizzle + drizzle-kit migrations | `drizzle-orm/node-postgres` on one module-level `pg` Pool registered with `attachDatabasePool(pool)` from `@vercel/functions`: Neon’s current recommendation for Vercel Fluid compute. It supports the interactive transactions that `select … for update` needs (the Neon HTTP driver does not). The app uses the pooled `DATABASE_URL`; drizzle-kit uses the direct `DATABASE_URL_UNPOOLED`, as Neon recommends for migrations |
| Validation | Zod | Every action input, webhook payload and AI reply |
| Auth | `iron-session` + `bcryptjs` | Signed cookie, two roles |
| Payments | `stripe` Node SDK, test keys from a US sandbox |  |
| Email | `mailtrap` Node SDK, sandbox mode | No domain needed |
| PDF | `@react-pdf/renderer` | Routes that render PDFs set `runtime = 'nodejs'` |
| AI | OpenRouter chat completions | Optional, server only |
| Tests | Vitest | Domain engine first |
| Hosting | Vercel Hobby, GitHub repo | Deploy from `main` on every push |

**Folder structure**

```text
coverline/
  README.md
  CLAUDE.md
  docs/SPEC.md docs/PROMPTS.md docs/decision-log.md docs/evidence/
  drizzle/                      # migrations, incl. append-only trigger
  src/
    proxy.ts                    # role guards for /broker and /account (Next 16 name for middleware; sits beside app/)
    app/
      login/page.tsx
      broker/page.tsx                     # policy list + KPIs
      broker/customers/new/page.tsx       # create customer + issue policy
      broker/policies/[id]/page.tsx       # policy workspace
      broker/integrations/page.tsx        # integration log
      account/page.tsx                    # policyholder home
      account/policies/[id]/page.tsx      # coverage, statement, pay
      account/payments/return/page.tsx    # Stripe Checkout return
      api/webhooks/stripe/route.ts
      api/documents/[id]/route.ts         # PDF download
    domain/                     # pure, no I/O
      types.ts money.ts dates.ts rating.ts engine.ts statement.ts
      __tests__/engine.test.ts
    server/
      db/schema.ts db/client.ts db/seed.ts db/reset.ts
      services/policyService.ts paymentService.ts refundService.ts
      services/documentService.ts emailService.ts eventService.ts aiService.ts
      integrations/stripe.ts integrations/mailtrap.ts integrations/openrouter.ts
      auth/session.ts auth/guards.ts
      actions/policyActions.ts actions/paymentActions.ts actions/emailActions.ts
    components/
      TraceDrawer.tsx StatementTable.tsx PolicyTimeline.tsx
      MoneyPreview.tsx StatusBadge.tsx Money.tsx
    pdf/
      Declarations.tsx Endorsement.tsx CancellationNotice.tsx
```

**Environment variables**

```text
DATABASE_URL=              # Neon pooled connection string (the app)
DATABASE_URL_UNPOOLED=     # Neon direct connection string (drizzle-kit migrations)
SESSION_SECRET=            # 32+ random characters
APP_URL=                   # https://coverline-<you>.vercel.app
STRIPE_SECRET_KEY=         # sk_test_... from the US sandbox
STRIPE_WEBHOOK_SECRET=     # whsec_... (stripe listen locally, the dashboard endpoint in production)
MAILTRAP_API_TOKEN=        # Settings > API Tokens; leave unset locally unless testing email (50 emails/month)
MAILTRAP_SANDBOX_ID=       # from the sandbox URL
MAILTRAP_FROM_EMAIL=       # any address, e.g. policies@coverline.test
OPENROUTER_API_KEY=        # optional, AI helpers, server only
OPENROUTER_MODEL=          # a model that lists structured_outputs, free if possible
```

No publishable key: hosted Checkout is a redirect and bank payments are confirmed on the server, so no Stripe code runs in the browser. Next.js reads `.env.local` itself; scripts (drizzle-kit, seed, reset) load it with Node’s built-in `--env-file=.env.local` or `process.loadEnvFile('.env.local')`, no dotenv. Local development uses a Neon `dev` branch; only Vercel uses `production`, so `db:reset` on a laptop never wipes what reviewers see.

**Layer rule:** pages and actions call services; services call the domain engine and the integrations; the domain engine calls nothing. That rule is what makes the money math testable in isolation.

## Pages and UI

Seven screens. Broker screens should feel like an internal tool people live in all day: dense tables, search, one-click actions with a preview. Policyholder screens use plain sentences and never show internal type names.

| Route | Who | What is on it |
|---|---|---|
| `/login` | Both | Email and password, plus “Continue as broker” and “Continue as policyholder” buttons |
| `/broker` | Broker | KPI strip (active policies, premium, total due, total credit); open change requests, oldest first; policy table with search: number, insured, status, term, coverages, balance, last activity; “New policy” button |
| `/broker/customers/new` | Broker | One form: customer details, annual revenue (with each coverage's rating worksheet line), term start, term end (start + 1 year, shown, not editable), GL (always), Cyber (optional from day one); live premium preview on the right; submit = T1, then a confirmation showing the new policyholder login |
| `/broker/policies/[id]` | Broker | Policy workspace (below) |
| `/broker/integrations` | Broker | Integration log: time, provider, direction, type, external ID, outcome badge, linked payment, refund or email; filters; expandable JSON; “Replay” on inbound rows |
| `/broker/journal` | Broker | Journal: every ledger line as a double entry (Premium receivable against Cash at Stripe or Unearned premium, by its sign), each policy's earning as of a date, and the trial balance of the four accounts, each with the screen it ties out with. Under **Reports** with the earned premium report, commissions and reconciliation |
| `/broker/commissions` | Broker | Commission report: every transaction with its premium and 15% of it (negative = chargeback), totals for premium, commission and chargebacks |
| `/account` | Policyholder | One card per policy: status, coverage in words, big “Amount due”, Pay by card / Pay by bank (test), pending payment notice, latest document |
| `/account/policies/[id]` | Policyholder | Coverage beside the amount due and Pay buttons, then tabs: Statement (“Why this amount?” on every line, Explain my bill, PDF), History, Payments, Documents, Certificates, Ask for a change (with each request's status and the broker's answer) |

**Broker policy workspace**

- **Header:** policy number, insured, status badge, term, balance as “Amount due $35.00” or “Credit $35.00”, policy premium (the sum of charges, reversals and return premiums; labelled “Earned premium” once cancelled).
- **Actions:** Add coverage, Correct effective date (Cyber only), Remove Cyber, Change limits (General Liability), Renew (once, while active), Cancel policy, Reinstate (only while cancelled), Copy payment link (the policyholder’s policy page), Email to action (AI, opens a dialog; opens by itself from a change request), Refund credit (only when there is refundable credit), Cancel pending payment (only while a bank payment is pending), Demo scenarios.
- **Coverages card:** code, limit, annual premium, effective to end date, live or superseded (superseded rows greyed with “replaced by T3”).
- **Tabs:**
   1. Timeline: T1 to Tn with type, effective date, recorded time, who, net amount, document link.
   2. Statement: every ledger line with running balance. Reversed lines are struck through with “reversed by L-000005”. Click any line to open the trace drawer. “As recorded: T1 T2 …” shows the statement as it stood right after an earlier transaction.
   3. Payments and refunds: status badges (open, pending, succeeded, failed, canceled), Stripe IDs that open the Stripe test dashboard.
   4. Documents and emails: PDF links, Mailtrap status (sent, captured) and a “Check emails” button.
   5. Certificates: the certificates of insurance made for this policy, with who made them and their check link.

**Every money action uses the same dialog:** form → “Preview” → a `MoneyPreview` listing each line that will post, its formula, the net change and the new balance → “Confirm”. Confirm sends back the net the broker saw; if the server’s re-plan differs, it asks for a new preview.

**Trace drawer** (the debrief feature)

| Part | Example for L-000006 |
|---|---|
| Header | L-000006 · +$1,565.00 · Cyber premium |
| Plain sentence | Cyber Liability from Feb 22 2027 to Jan 1 2028 is 313 days of a 365-day term. |
| Formula | $1,825.00 × 313 ÷ 365 = $1,565.00 |
| Caused by | CVL-2027-000001-T3, correct effective date, recorded Mar 22 2027 by the broker, reason “Start date was Feb 22 per signed application” |
| Linked lines | Replaces L-000003 (reversed by L-000005) |
| Balance | Before $−1,530.00 → after $35.00 |
| Broker-only extras | Stripe IDs for any payment or refund, Mailtrap message ID for the email |

**Look and feel rules**

- Money is right-aligned in tabular numbers, always with two decimals and a sign on ledger lines.
- Dates read “Feb 22, 2027”. Effective and recorded dates always appear side by side when both exist.
- Format date-only values in UTC (`timeZone: 'UTC'`, or straight from the `YYYY-MM-DD` string). `new Date('2027-02-22')` is UTC midnight, which a browser in a US time zone shows as Feb 21.
- Status uses badges with a short word, not colour alone.
- Every table has an empty state and every action has a loading state and an error message in plain words.
- Desktop first, but nothing breaks at phone width.

## API routes and webhooks

User actions are Server Actions; only webhooks and PDF downloads are HTTP routes. Every money action has a `preview…` twin that returns the plan without writing.

**Server Actions**

| Action | Role | Input | Result |
|---|---|---|---|
| `createCustomerAndIssuePolicy` | Broker | customer fields, `termStartDate`, `includeCyber` | policy ID and the new policyholder login; T1 posted; Stripe Customer created after commit; declarations emailed; refused if the email already has a login |
| `createScenarioPolicy` | Broker | none | a fresh copy of the scenario policy for Acme Robotics (GL, Cyber from Mar 1), fully paid with real Stripe test payments; no emails |
| `previewAddCoverage` / `addCoverage` | Broker | `policyId`, `code`, `effectiveDate`, `reason`, `expectedNetCents` | plan / T2 posted |
| `previewCorrection` / `correctEffectiveDate` | Broker | `policyId`, `coverageId`, `newEffectiveDate`, `reason`, `expectedNetCents` | plan / T3 posted |
| `previewCancellation` / `cancelPolicy` | Broker | `policyId`, `cancelDate`, `reason`, `expectedNetCents`, `expectedRefundCents` | plan with refund slices / T4 posted, refunds started |
| `refundCredit` | Broker | `policyId` | refund rows for the refundable credit (credit − pending refunds), Stripe refunds started; also how a failed refund is refunded again (new `RFD-` number and key) |
| `retryRefund` | Broker | `refundId` | only for a refund whose Stripe call never got an answer: the same request with the same key |
| `cancelPendingPayment` | Broker | `paymentId` | cancels the pending PaymentIntent in Stripe and applies the response: payment → `canceled` |
| `startCardPayment` | Policyholder | `policyId` | redirect to a fresh Stripe Checkout Session for the full payable amount |
| `startBankPayment` | Policyholder | `policyId`, `testOutcome` (`success`, `processing`, `insufficient_funds`) | payment ID, status from Stripe |
| `resendDocument` | Broker | `documentId` | new Mailtrap message |
| `replayEvent` | Broker | `integrationEventId` | runs the stored event through the handler again; `delivery_count` goes up and nothing else changes |
| `checkEmails` | Broker | `policyId` | reads the Mailtrap sandbox and marks the policy’s emails captured |

**HTTP routes**

| Route | Purpose | Protection |
|---|---|---|
| `POST /api/webhooks/stripe` | Stripe events | Signature check with `stripe.webhooks.constructEvent` on the raw body |
| `GET /api/documents/[id]` | Download the stored PDF | Session: broker, or the policyholder who owns the policy |

**Webhook pipeline** (`eventService.handle`)

1. Verify the Stripe signature on the raw body. Fail → 400, nothing stored.
2. Retrieve the current object from Stripe by its ID (PaymentIntent, Checkout Session or Refund), outside any DB transaction.
3. One DB transaction:
   1. Insert the event into `integration_events`; on conflict with `(provider, direction, external_id)`, increase `delivery_count`. If the existing row’s outcome is anything but `error`, it was already handled: commit, return 200, stop.
   2. Find the payment or refund by Stripe ID, else by `metadata.payment_id` / `metadata.refund_id`. Not in this database → outcome `ignored_unknown`, return 200 (events from a local run reach production too). Otherwise lock its policy row (`select … for update`).
   3. Apply the status with a compare-and-set on the current status. Payments: open → pending → succeeded, failed or canceled; failed → succeeded is allowed for the same PaymentIntent; succeeded is final. Refunds: pending → succeeded or failed, and succeeded → failed. Already in that state (the action applied Stripe’s response first) → `already_applied`. A change that would move backward (a late `processing` after `succeeded`) → `ignored_stale`.
   4. Post the ledger line if one is due (`payment`, `refund` or `refund_reversal`). A unique violation on the ledger’s partial indexes means it is already posted, not an error.
   5. Set the outcome (`processed`, `already_applied`, `ignored_type`, `ignored_unknown`, `ignored_stale`).
4. On any error: roll back, record the event with outcome `error` and the message, return 500 so Stripe retries; the retry processes it again.

**Outbound calls**

- Every Stripe, Mailtrap and OpenRouter call is logged as an `outbound` row in `integration_events` with the object ID it returned.
- Emails and Stripe refunds are sent **after** the money transaction commits, never inside it. Await them in the same Server Action (or hand them to `after()` from `next/server`, which is best-effort); never leave a promise un-awaited, because Vercel can freeze the function once the response is sent. If Mailtrap fails, the email row shows `failed` with a “Resend” button; if Stripe’s refund call fails, the refund row stays `pending` with the error and a “Retry refund” button. The ledger is never left half-written.
- The PDF is rendered once, inside the action, and stored in `documents.pdf`; the email attaches those bytes and downloads serve them, so a later correction never changes an earlier document.

## Testing

The domain engine gets real unit tests with the exact scenario numbers; everything else gets one scripted manual run before recording. Amounts below are in cents.

**Unit tests (Vitest, `src/domain/__tests__/`)**

| Test | Input | Expected |
|---|---|---|
| Days, full term | 2027-01-01 → 2028-01-01 | 365 |
| Days, leap term | 2028-01-01 → 2029-01-01 | 366 |
| Days, Cyber recorded | 2027-03-01 → 2028-01-01 | 306 |
| Days, Cyber corrected | 2027-02-22 → 2028-01-01 | 313 |
| Pro-rata, Cyber recorded | 182500 × 306 ÷ 365 | 153000 |
| Pro-rata, Cyber corrected | 182500 × 313 ÷ 365 | 156500 |
| Correction, earlier date | Mar 1 → Feb 22 | lines −153000, +156500; net +3500 |
| Correction, later date | Mar 1 → Mar 8 | lines −153000, +149500; net −3500 |
| Correction, twice | Mar 1 → Feb 22, then Feb 22 → Feb 15 | second correction: lines −156500, +160000; net +3500 |
| Correction, invalid | same date, date outside term, cancelled policy, GL coverage | each throws a named error |
| Add coverage, already live | add Cyber when Cyber is live | throws `InvalidCoverageError` |
| Term end | 2027-01-01; 2028-02-29 | 2028-01-01; 2029-03-01 |
| Pro-rata, leap term | 182500 × 306 ÷ 366 | 152582 (152581.97 rounded half up) |
| Cancellation, fully paid | cancel 2027-07-01 | GL −184000, Cyber −92000, refund 276000 |
| Cancellation, $35 unpaid | cancel 2027-07-01 | refund 272500 |
| Cancellation, $35 credit not yet refunded | correct to Mar 8, then cancel 2027-07-01 | GL −184000, Cyber −92000, refund 279500 |
| Cancellation, credit refund still pending | correct to Mar 8, Refund credit 3500 pending, then cancel 2027-07-01 | refund 276000 |
| Refund credit, refund already pending | credit 3500, a 3500 refund pending | nothing to refund |
| Cancellation before Cyber starts | cancel 2027-02-01, fully paid | GL −334000, Cyber −153000 (all of it), refund 487000 |
| Cancellation on the term start | cancel 2027-01-01, GL only, paid | GL −365000, refund 365000 |
| Cancellation, date outside term | 2026-12-18 or 2028-01-01 | throws `InvalidDateError` |
| Cancellation, pending payment | any | throws `PendingPaymentError` |
| Rounding holds | annual 100000, every cancel date in the term, 365- and 366-day terms | charged − returned = earned, every day |
| Refund allocation | payments 365000, 153000, 3500; refund 276000 | one slice of 276000 from the 365000 payment |
| Refund allocation, two slices | payments 365000, 153000; refund 400000 | 365000 from the first, 35000 from the second |
| Refund allocation, skips unpaid | a failed 365000 payment, a succeeded 153000 payment; refund 3500 | one slice from the 153000 payment |
| Statement | full story from Core workflow | running balance ends at 0, ten lines |

**Database tests (against a Neon branch)**

- Updating or deleting a `ledger_entries` row raises “ledger_entries is append-only”.
- The same `payment_intent.succeeded` processed twice → one ledger line, `delivery_count` = 2.
- Reversing the same line twice violates the unique `reverses_entry_id`.
- A second `premium_charge` for the same coverage row violates `one_charge_per_coverage`.

**Service tests (Stripe mocked)**

- A handler that throws → outcome `error`, 500; the same event delivered again is processed, not counted as a duplicate.
- A webhook that arrives before Coverline saved the Stripe ID is found through `metadata`.
- An older event after a newer one (`processing` after `succeeded`) → `ignored_stale`, nothing changes.
- An event for a payment this database does not have → `ignored_unknown`, 200.
- A refund that goes `succeeded` → `failed` → one `refund` line, then one `refund_reversal`; the credit is back.
- A retried Stripe call sends the same idempotency key and parameters; refunding again after a failure uses a new refund row and key.
- An action applies Stripe’s response (refund `succeeded`); the webhook for the same state → `already_applied`, still one ledger line.
- A payment webhook and a cancellation on the same policy wait for each other on the policy row lock.

**Seed**

The seed calls the same service as `createScenarioPolicy`: card PaymentIntents confirmed on the server with Stripe’s test payment method (`pm_card_visa`), `succeeded` at once, applied through the webhook’s own function at the real time. The webhook that follows records `already_applied`.

**Manual run before recording** (tick each one)

- [ ] Reset and seed: `npm run db:reset` (uses `TRUNCATE … RESTART IDENTITY CASCADE`, which the row trigger does not block), then `npm run db:seed`
- [ ] Broker creates a customer and issues a policy; the confirmation shows the new policyholder login; declarations email shows in the Mailtrap sandbox with the PDF attached
- [ ] That new policyholder signs in and pays by card 4242; balance goes to $0.00
- [ ] Policyholder pays by bank with `processing`; payment shows pending; Pay button hides
- [ ] Bank payment with `insufficient_funds` shows failed with Stripe’s reason
- [ ] Broker cancels a payment stuck pending: it shows canceled and the Pay button returns
- [ ] Add Cyber, pay, then correct to an earlier date: $35.00 due, original lines still visible
- [ ] Correct to a later date on a second policy: $35.00 credit, “Refund credit” works
- [ ] Cancel: return premium lines, one Stripe refund, balance $0.00
- [ ] Policy paid with card 4000 0000 0000 5126, then cancelled: the refund line posts, a few minutes later a `refund_reversal` line undoes it, the credit is back and “Refund credit” refunds it again
- [ ] Replay a Stripe event from the integration log: duplicate counted, balance unchanged
- [ ] “Check emails” marks every email of the policy as captured in the Mailtrap sandbox
- [ ] Every number on the statement opens a trace that matches the formula

## 24-hour build plan

Money logic and tests come before any polish, and the app is live on Vercel by hour 3 so every later step is tested in production. The trial window is 48 hours from your chosen start; if you take it, sleep 5 hours after hour 17 and record the video fresh.

**Hours 0–1: accounts**

- [ ] Stripe account plus a blank US sandbox (`stripe get /v1/account` shows `US`); Cards and ACH Direct Debit on in that sandbox
- [ ] One server-confirmed `pm_usBankAccount_processing` PaymentIntent from a script: it must come back `processing`, not `requires_action` (else switch the bank path to Checkout now)
- [ ] Mailtrap account, Email Sandbox open, API token and sandbox ID copied; one test send from `policies@coverline.test`
- [ ] Neon project with a `dev` branch for local work; GitHub repo `coverline`; Vercel project linked to it
- [ ] First decision log entries (track, pricing, cancellation rule)

**Hours 1–3: skeleton in production**

- [ ] Next.js + TypeScript + Tailwind + shadcn/ui
- [ ] Drizzle schema and first migration, including the append-only trigger
- [ ] Login, session, `proxy.ts`, seeded demo users
- [ ] Deployed; both demo logins work on the Vercel URL

**Hours 3–6: policy engine**

- [ ] `money`, `dates`, `rating`, `engine`, `statement`
- [ ] Every unit test in Testing passes

**Hours 6–9: broker core**

- [ ] Create customer and issue policy (T1)
- [ ] Policy workspace: header, coverages, Timeline and Statement tabs
- [ ] Add coverage with preview (T2)

**Hours 9–12: Stripe payments**

- [ ] Stripe Customer on customer creation
- [ ] Card payment through Checkout; bank payment with test tokens
- [ ] Stripe webhook with signature check, fresh retrieve, event row in the same transaction, compare-and-set status
- [ ] Integration log page with Replay
- [ ] Checkpoint: pay on production, ledger line appears once

**Hours 12–15: the test scenario**

- [ ] Correct effective date with preview (T3), both directions
- [ ] Trace drawer on every statement line
- [ ] Refund credit

**Hours 15–17: cancellation and refunds**

- [ ] Cancel with preview (T4), return premium lines
- [ ] Refund allocation, Stripe refunds after commit, refund webhooks, Retry refund

**Hours 17–19: documents**

- [ ] Declarations, endorsement and cancellation PDFs
- [ ] Mailtrap sending after commit; “Check emails” reads the sandbox back

**Hours 19–21: policyholder side, AI, polish**

- [ ] `/account` home, policy page, Pay buttons, pending notice, “Why this amount?”
- [ ] UI polish pass on the broker workspace
- [ ] Seed script with real Stripe test payments; run the manual checklist on production

- [ ] AI helpers: Email to action first, then Explain my bill (2 hours max, only if the hour-15 scenario checkpoint passed)

**Hours 21–23: submission material**

- [ ] README and decision log final
- [ ] Evidence screenshots from Stripe, Mailtrap and the integration log
- [ ] Record the video (script in Submission)

**Hour 23–24: buffer and submit**

**If you fall behind, cut in this order:** Explain my bill → Check emails read-back → refund-failure path → Email to action → bank payment picker (keep card, plus `pm_usBankAccount_processing` for pending) → policyholder polish. Never cut: the correction flow, the trace drawer, tests, the decision log.

## Submission

Corgi asks for five things before the deadline; each one is ready by hour 23.

- [ ] **Deployed app link:** `https://coverline-<you>.vercel.app`
- [ ] **Demo credentials for both roles:** in the submission form and on the login page
- [ ] **Repository link:** public GitHub repo with “Track 1: Policy administration” at the top of the README and `docs/decision-log.md`
- [ ] **Video, 5 minutes or less:** unlisted YouTube or Loom
- [ ] **Sandbox evidence:** `docs/evidence/` in the repo with Stripe and Mailtrap screenshots, plus an export of the integration log as JSON

**README outline**

1. Coverline in one line, Track 1, live URL, demo logins.
2. Reviewer path in 2 minutes: open CVL-2027-000001, correct Cyber to Feb 22, watch $35.00 appear, open its trace.
3. Integrations: the live-vs-simulated table and the Stripe test inputs.
4. Money rules: formula, day count, rounding, corrections, cancellation and refunds.
5. Architecture diagram and the layer rule.
6. Run locally: env vars, `stripe listen`, `db:migrate`, `db:seed`, `test`.
7. What I simplified and what I would build next.
8. How I used AI: coding agent for scaffolding, UI and test boilerplate; I designed the data model, money rules and ledger posting, and reviewed every line of money code.

**Video script (5:00)**

| Time | Show | Say |
|---|---|---|
| 0:00–0:20 | Login page | Track 1, what Coverline does, two roles |
| 0:20–0:50 | Broker issues a policy | Premium preview, T1, declarations email in the Mailtrap sandbox |
| 0:50–1:30 | Policyholder pays by card; a bank payment stays pending | Only succeeded payments touch the ledger |
| 1:30–2:00 | Broker adds Cyber from Mar 1 | $1,825.00 × 306 ÷ 365 = $1,530.00 |
| 2:00–3:00 | The scenario: paste the broker’s note, AI pre-fills the correction to Feb 22 | AI only fills the form, the engine does the math: preview, reversal, new charge, $35.00 due; original lines stay visible |
| 3:00–3:30 | Trace drawer on $1,565.00 | Formula, the action behind it, the Stripe payment behind the balance |
| 3:30–4:15 | Cancel on Jul 1 | Return premium, one Stripe refund of $2,760.00, balance $0.00 |
| 4:15–4:45 | Integration log, Replay | Duplicate counted, ledger unchanged |
| 4:45–5:00 | README section | What I left out and what comes next |

## Decision log

The brief asks for a short, dated log in the repo. It lives in `docs/decision-log.md` (one copy only): newest entries at the top, each dated when the call was made.

## Debrief prep

The debrief is 15 points of explaining live. They will change the Cyber date and ask how the app got the amount, then ask about one thing you left out.

**Explain any correction in three sentences**

1. “Cyber costs $1,825.00 a year on a 365-day term, so $5.00 a day.”
2. “Moving the start to Feb 22 means 313 covered days, so the right charge is $1,565.00 instead of $1,530.00.”
3. “We never edit the old charge: we reverse it and post the new one, so the customer sees both and owes the $35.00 difference.”

**Quick reference: Cyber start date vs amount** (original charge $1,530.00 from Mar 1)

| New start date | Covered days | New charge | Net change | Customer sees |
|---|---|---|---|---|
| Feb 15 | 320 | $1,600.00 | +$70.00 | Amount due $70.00 |
| Feb 22 | 313 | $1,565.00 | +$35.00 | Amount due $35.00 |
| Mar 1 | 306 | $1,530.00 | $0.00 | Refused: same date |
| Mar 8 | 299 | $1,495.00 | −$35.00 | Credit $35.00 |
| Mar 15 | 292 | $1,460.00 | −$70.00 | Credit $70.00 |

Rule of thumb: every day earlier adds $5.00, every day later removes $5.00.

**What the customer sees after a correction:** the original charge (marked “replaced”), the reversal, the corrected charge, the new amount due or credit, and an email with the endorsement PDF showing the old and new dates.

**“One thing you left out”: prepare these three**

| Left out | Why | How I would add it |
|---|---|---|
| The premium audit | Revenue is rated as the broker enters it at issue | True the premium up at year end against audited revenue with an `audit` transaction (reverse and re-bill, like every change) |
| Installment billing | One full payment keeps “amount due” simple | A billing schedule table; each installment becomes a receivable; payments apply oldest first |
| Taxes and fees | State premium taxes vary by state and line | Separate ledger line types (`tax`, `fee`) so premium math stays untouched |

**Likely questions**

- *Why an append-only ledger?* Audit and reconciliation. Every number must be explainable later, and editing destroys that history.
- *Same webhook twice, or out of order?* The event row is written in the same transaction that applies it, so a duplicate is counted and changes nothing; the handler applies the object fetched fresh from Stripe, statuses change only by compare-and-set, and unique indexes on the ledger are the last guard.
- *What if a refund fails?* If it fails before succeeding, the refund row is marked failed with Stripe’s reason and no line posts. If Stripe first said `succeeded` and later `failed` (it can, for up to about 30 days in live mode), a `refund_reversal` line undoes the refund line. Either way the credit is visible again and the broker refunds it with “Refund credit”, a new refund with a new key.
- *What if they correct the same date twice?* The second correction reverses the first correction’s charge, exactly like the first one did; each step stays on the statement.
- *Why cents as integers?* Decimals in floating point drift; $0.10 + $0.20 is not exactly $0.30.
- *Leap years?* Term days are the real days in the term, so a term with Feb 29 divides by 366.
- *Effective date vs recorded date?* Effective is when it counts in the real world; recorded is when we learned it. Math uses effective; history shows both.
- *How would this run in production?* Webhooks onto a queue; an outbox table for emails and refunds instead of after-commit calls; the double entry the Journal page derives, stored with each line and extended with taxes and commission payable; a daily job that reconciles Stripe balance transactions against the ledger.
- *What did AI do?* Be specific: what you generated, what you designed, what you checked by hand. The money engine and its tests are the parts to own completely.

- *What if the AI suggestion is wrong?* It can only pre-fill a form. The engine computes the amount, the broker sees the preview and confirms, and the suggestion, its quote and the outcome are logged. With AI off, every flow still works.

## Risks and fallbacks

Most risks are setup problems in the first three hours; each has a fallback that keeps the core workflow intact.

| Risk | Early sign | Fallback |
|---|---|---|
| Stripe won’t give you a US sandbox | No country choice in the sandbox’s Business settings (it appears only on a blank sandbox, “Copy live account” off) | Cards still work in any sandbox: keep card payments and refunds, drop the bank path and say so in the README. PayPal sandbox is the last resort |
| Server-confirmed bank payments with test tokens fail | Stripe error about mandate or customer, or `requires_action`, on the first try | Use Checkout with `allowed_payment_method_types=['us_bank_account']` and Stripe’s test bank; or keep card plus one `pm_usBankAccount_processing` payment for the pending state |
| Mailtrap send fails or the free quota runs out | 401, 403, 429 or `550 too many emails per second` from the send API | Check the token has access to that sandbox; email rows show failed with Resend; keep sends to real demo actions (budget above); if still blocked, log emails in-app and mark Mailtrap “simulated” in the README |
| Webhooks never arrive on Vercel | Stripe dashboard shows 401 or 307 responses | Register webhooks on the production domain, not a preview URL, since preview deployments sit behind Vercel login |
| Neon transactions error | “No transactions support in neon-http driver” | You are on the HTTP driver: use `drizzle-orm/node-postgres` with a `pg` Pool as in Architecture |
| Too many database connections on Vercel | Connection errors under a burst of requests | Keep the pooled `DATABASE_URL` for the app and register the pool with `attachDatabasePool` |
| PDF rendering breaks on Vercel | Build or runtime error in `@react-pdf/renderer` | Set `runtime = 'nodejs'`; if it still fails, use `pdf-lib` with a plain layout |
| Reviewers have already corrected the seeded policy | The scenario policy shows T3 already | A broker-only “Demo scenarios” menu that creates a fresh copy with real Stripe test payments: fully paid, or one more real action on top (correction due or credit, limits raised, cancelled and refunded) |
| Running out of time | Behind the plan at hour 12 | Follow the cut list in the build plan; never cut corrections, trace, tests or the decision log |
| Mistakes from no sleep | Numbers that do not match the quick-reference table | Trust the unit tests and the table; take the 5-hour sleep the 48-hour window allows |

**Sources**

- [Stripe: ACH Direct Debit test account numbers and tokens](https://docs.stripe.com/payments/ach-direct-debit/set-up-payment.md?payment-ui=direct-api)
- [Stripe: ACH Direct Debit eligibility by country](https://docs.stripe.com/payments/ach-direct-debit.md)
- [Stripe: sandbox settings and sandbox country](https://edge-docs.stripe.com/sandboxes/dashboard/sandbox-settings)
- [Stripe: opening an account in Indonesia (invite-only)](https://support.stripe.com/questions/requirements-to-open-a-stripe-account-in-indonesia?locale=en-US)
- [Stripe: refund.created, refund.updated, refund.failed for all refunds](https://docs.stripe.com/changelog/acacia/2024-10-28/refund-webhook-update)
- [Stripe: refunds and failed refunds](https://docs.stripe.com/payments/cards/refunds)
- [Mailtrap: Email Sandbox](https://mailtrap.io/email-sandbox.md)
- [Mailtrap: sandbox API integration and tokens](https://docs.mailtrap.io/email-sandbox/setup/sandbox-api-integration)
- [Mailtrap: official Node.js client (6.x, `sandboxId`)](https://github.com/railsware/mailtrap-nodejs)
- [Mailtrap: list sandbox messages](https://docs.mailtrap.io/developers/email-sandbox/messages/get-messages)
- [Mailtrap: Email Sandbox pricing and limits](https://mailtrap.io/pricing/?tab=email-sandbox)
- [Stripe: test refunds, including asynchronous refund failure](https://docs.stripe.com/testing#refunds)
- [Stripe: `payment_method_types` removed in 2026-09-30.endive](https://docs.stripe.com/changelog/endive/2026-09-30/removes-the-payment-method-types-parameter-from-payment-intents-and-setup-intents)
- [Stripe: idempotent requests](https://docs.stripe.com/api/idempotent_requests)
- [Stripe: webhook retries](https://docs.stripe.com/webhooks#automatic-retries)
- [Next.js: upgrading to version 16 (`proxy.ts`, async request APIs, `next lint` removed)](https://nextjs.org/docs/app/guides/upgrading/version-16)
- [Next.js: `after()`](https://nextjs.org/docs/app/api-reference/functions/after)
- [Neon: connecting from Vercel](https://neon.com/docs/guides/vercel-connection-methods)
- [Neon: Drizzle migrations use the direct connection](https://neon.com/docs/guides/drizzle-migrations)
- [Postmark: why a Gmail address can’t be a sender](https://postmarkapp.com/blog/why-cant-i-use-gmail-address)
- [OpenRouter: structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs)
- [Supabase: free project pausing](https://supabase.com/docs/guides/platform/pausing-projects)
- [Neon: free plan and scale to zero](https://neon.com/faqs/best-free-low-cost-managed-postgres-services)
- Corgi: Full Stack Software Engineer job post and the work trial brief (kept locally in `Job-Specification/`, not committed)

