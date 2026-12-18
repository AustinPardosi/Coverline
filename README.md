<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design-system/assets/Logos/coverline-logo-reverse.svg">
  <img src="design-system/assets/Logos/coverline-logo.svg" alt="Coverline" width="300">
</picture>

### Policy administration where every dollar has a reason

**Corgi work trial · Track 1: Policy administration**

[![Track 1](https://img.shields.io/badge/Corgi_trial-Track_1_%C2%B7_Policy_administration-155a52)](docs/SPEC.md)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](tsconfig.json)
[![Postgres](https://img.shields.io/badge/Postgres-Neon-4169e1?logo=postgresql&logoColor=white)](drizzle/)
[![Stripe](https://img.shields.io/badge/Stripe-test_mode-635bff?logo=stripe&logoColor=white)](#integrations)
[![Mailtrap](https://img.shields.io/badge/Mailtrap-Email_Sandbox-22d172)](#integrations)
[![Tests](https://img.shields.io/badge/tests-356_passing-e8a33d?logo=vitest&logoColor=white)](#testing)

**[Live app](https://coverline-beta.vercel.app)** · **[Video](https://drive.google.com/file/d/1LwCECwMvtufycOrmGSw_YJxk5g4odDLi/view)** · **[Screenshots](#a-look-around)** · **[Reviewer path](#reviewer-path-2-minutes)** · **[Decision log](docs/decision-log.md)** · **[Spec](docs/SPEC.md)**

</div>

---

## In 30 seconds

An insurance policy is a promise that changes over time. Coverage gets added, a start date turns out to be wrong, or the customer cancels halfway through the year. Each change moves money, and it is easy to end up with a bill nobody can explain.

**Coverline** is the back office for one commercial insurance product, built so that never happens:

- **The broker** issues a policy, adds coverage, corrects dates and cancels. Every money change shows a preview first and is confirmed second.
- **The policyholder** pays by card or bank and reads a statement in plain words. They can click any line and see exactly why it is that amount.
- **Behind the scenes**, money is never edited, only added to. A wrong charge is reversed and replaced, so the full history stays on the statement. Payments, refunds and emails are real calls to the Stripe and Mailtrap sandboxes, and each one is recorded and traceable.

> **The one-line idea:** if a regulator, an accountant or the customer points at any number, the app can say where it came from: the formula, the action that caused it, and the Stripe record behind it.

<p align="center">
  <img src="docs/screenshots/policy.jpg" alt="A broker's policy page: Bluewater Freight, $5,500.00 due, General Liability raised from $1M/$2M to $2M/$4M on Apr 1, with the replaced coverage row kept and marked" width="100%">
  <br>
  <sub>A policy mid-term: General Liability's limits were raised on Apr 1, so the old row is kept and marked replaced, and the bars show each stretch.</sub>
</p>

## Highlights

- **Every number explains itself.** Click any statement line: the formula, the days, the rating worksheet, the transaction, who did it and why, the email it sent, and the balance before and after. [See it](#a-look-around)
- **History can't be rewritten.** A Postgres trigger refuses `UPDATE` and `DELETE` on the ledger. A wrong charge is reversed and replaced, never edited, so the statement keeps the whole story.
- **Preview, then confirm, under a lock.** Every money action shows its lines first. Confirming re-plans under `select … for update` and refuses with "Policy changed, preview again" if anything moved.
- **Real Stripe, end to end.** Card Checkout, US bank debits that stay pending until they clear, refunds, refunds that fail after succeeding, and card disputes, all through 13 signed, de-duplicated webhooks. Reconciliation checks every row against Stripe and repairs a missed webhook in one click.
- **Real email, confirmed.** Each document goes to the Mailtrap sandbox as a PDF, and **Check emails** reads the sandbox back, so "sent" becomes "captured".
- **The books, from the same lines.** A double-entry journal with a trial balance, earned and unearned premium as of any date, and commissions with chargebacks. Nothing is stored twice; each report ties out with another.
- **The full policy lifecycle.** Issue with revenue-based rating, add Cyber, correct a date, remove Cyber, change limits mid-term, renew, cancel pro-rata or short-rate, and reinstate.
- **The statement as it was.** Pick any past transaction (T1, T2, …) and see the statement exactly as it stood then.
- **AI that can't touch money.** It reads a customer's email and fills in the right form, quoting the sentence it used; the engine does the maths and the broker confirms.
- **356 tests.** Every golden number to the cent, property tests over every day of 365- and 366-day terms, and service tests on a real Postgres.
- **Works on a phone**, for both the broker and the policyholder.

## Contents

- [Try it](#try-it)
- [A look around](#a-look-around)
- [The story of one policy](#the-story-of-one-policy)
- [Features](#features)
- [How it works](#how-it-works)
- [Money rules](#money-rules)
- [Integrations](#integrations)
- [Guarantees and where they are enforced](#guarantees-and-where-they-are-enforced)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Run it locally](#run-it-locally)
- [What I simplified, and what comes next](#what-i-simplified-and-what-comes-next)
- [AI features](#ai-features)

---

## Try it

| | |
| --- | --- |
| **Live app** | **https://coverline-beta.vercel.app** |
| **Video walkthrough (5 min)** | [Watch on Google Drive](https://drive.google.com/file/d/1LwCECwMvtufycOrmGSw_YJxk5g4odDLi/view) |

| Role | Email | Password |
| --- | --- | --- |
| Broker | `broker@coverline.test` | `Coverline-Demo-2026` |
| Policyholder (Acme Robotics Inc.) | `owner@acmerobotics.test` | `Coverline-Demo-2026` |

The sign-in page has a one-click button for each role. Everything runs in test mode: no real money moves and no real email is sent.

### Reviewer path (2 minutes)

1. Sign in as the **broker** and open **CVL-2027-000001**. It is Acme Robotics' policy for 2027-01-01 to 2028-01-01, with General Liability from Jan 1 ($3,650.00) and Cyber from Mar 1 ($1,530.00). Both are paid with real Stripe test payments, so the balance is $0.00.
   > If someone has already corrected it, open **Demo scenarios** on the policy list and create **Paid in full** for a fresh copy.
2. Click **Correct effective date**, choose **Feb 22, 2027**, type a reason (for example "Start date was Feb 22 per signed application") and click **Preview**. The engine shows two lines: a reversal of the old charge, −$1,530.00, and a new charge, +$1,565.00 (313 of 365 days). The net is **+$35.00**.
3. Click **Confirm and post**. The original charge stays on the statement, struck through and marked as reversed, and the policy now shows **$35.00 due**. An endorsement PDF is emailed to the Mailtrap sandbox.
4. Click the **+$1,565.00** line. The trace drawer shows the formula ($1,825.00 × 313 ÷ 365), the transaction behind the line, and the balance before and after it.
5. Sign in as the **policyholder**, open the policy and click **Explain my bill**. Then pay the $35.00 with card `4242 4242 4242 4242`.
6. Back as the broker, click **Change limits**, pick **$2M per occurrence, $4M aggregate** from **Jul 1, 2027** and preview: −$3,650.00, +$1,810.00 for Jan 1 to Jul 1 at the old limits, +$2,760.00 for Jul 1 to Jan 1 at the new ones, net **+$920.00**.
7. As the policyholder, make a **certificate of insurance** for "BigCo Inc." and click **Check it**. That public page is what BigCo sees. Correct or cancel the policy as the broker, and the same link says so.

You can also paste the broker's note into **Email to action** on the policy page. The AI fills in the same correction form, and you still preview and confirm.

---

## A look around

Every screenshot is the deployed app on the demo data.

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/book.jpg" alt="The broker's policy list with four KPI tiles and nine policies">
<p><b>The book.</b> Every policy with its status, coverages, balance and last activity. The tiles are summed from the ledger, never typed.</p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/preview.jpg" alt="Correct Cyber's effective date preview: reversal −$1,530.00, new charge +$1,565.00, net +$35.00">
<p><b>Preview, then confirm.</b> Moving Cyber's start from Mar 1 to Feb 22 reverses the old charge (−$1,530.00) and posts a new one (+$1,565.00), each with its formula. Net +$35.00.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/email-to-action.jpg" alt="Email to action: the AI filled in the correction form and quotes the customer's sentence">
<p><b>Email to action.</b> Paste a customer's email and the AI opens the right form, already filled in, quoting the exact sentence it used. It never computes or posts money.</p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/statement-as-recorded.jpg" alt="The statement as recorded after the correction: the old charge struck through and reversed by L-000047">
<p><b>The statement, as recorded.</b> The old charge stays, struck through and "reversed by L-000047". T1…T4 show the statement exactly as it stood after each transaction.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/trace.jpg" alt="Trace drawer for +$1,565.00: 313 of 365 days, the formula, the revenue rating, who, why, the Mailtrap ID and the balance">
<p><b>Trace any line.</b> $1,825.00 × 313 ÷ 365 = $1,565.00, the revenue it was rated on, the transaction, who and why, the email it sent, and the balance before and after.</p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/policyholder.jpg" alt="The policyholder's policy page: coverage in plain words, Paid up $0.00, covered and returned days">
<p><b>The policyholder's view.</b> Coverage in plain words, what they owe, the days covered and returned, and a statement with no internal codes.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/why-this-amount.jpg" alt="Why this amount? for the policyholder: the formula and a start date that was corrected">
<p><b>"Why this amount?"</b> The same trace in the customer's words: "A start date on your policy was corrected."</p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/dispute.jpg" alt="A card payment marked Disputed, needs response, with Submit evidence and Accept dispute">
<p><b>Card disputes.</b> Stripe takes the money back, Coverline posts it as due again, and the broker submits evidence or accepts, right on the payment.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/reconciliation.jpg" alt="Stripe reconciliation: payments, refunds and disputes all tie out">
<p><b>Reconciliation.</b> Every payment, refund and dispute checked against Stripe: $73,514.40 collected = $73,514.40 on the ledger. Everything ties out.</p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/journal.jpg" alt="Journal: trial balance with debits equal to credits, and one journal entry per ledger line">
<p><b>Journal.</b> The ledger as double entry: a trial balance where debits equal credits, and each account ties out with another screen.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/earned-premium.jpg" alt="Earned premium report as of Jul 1, 2027, with each policy's formula">
<p><b>Earned premium.</b> Earned and unearned for the whole book as of any date, each figure with its formula. Unearned is exactly what a cancellation that day would return.</p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/commissions.jpg" alt="Commission report: 15% of each transaction's premium, with chargebacks">
<p><b>Commissions.</b> 15% of the premium each transaction wrote. Returned premium takes its share back as a chargeback.</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/integration-log.jpg" alt="Integration log of Stripe and Mailtrap calls with outcomes such as Processed and Already applied">
<p><b>Integration log.</b> Every Stripe event and every outbound call. A webhook that arrives after the action already applied it shows "Already applied" and posts nothing.</p>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/sign-in.jpg" alt="Sign-in page with one-click demo buttons for the broker and the policyholder">
<p><b>Sign in.</b> One click for each demo role. Everything runs in test mode.</p>
</td>
</tr>
</table>

---

## The story of one policy

The seeded scenario follows a single policy through a year. Here is its coverage on a calendar:

```mermaid
gantt
    title CVL-2027-000001 · coverage over the 2027 term
    dateFormat YYYY-MM-DD
    axisFormat %b
    section General Liability
    GL at 3650 USD a year          :done, gl, 2027-01-01, 2027-07-01
    section Cyber
    Cyber from Mar 1 (replaced)    :crit, c1, 2027-03-01, 2027-07-01
    Cyber from Feb 22 (corrected)  :active, c2, 2027-02-22, 2027-07-01
    section Cancellation
    Cancelled Jul 1                :milestone, m1, 2027-07-01, 0d
```

And here is what the policyholder's statement looks like by the end. Ten lines, and the balance ends at exactly $0.00:

| # | What happened | Line | Amount | Balance |
| ---: | --- | --- | ---: | ---: |
| 1 | **T1** Policy issued, General Liability from Jan 1 | Premium charge | +$3,650.00 | $3,650.00 |
| 2 | Card payment (Stripe) | Payment | −$3,650.00 | $0.00 |
| 3 | **T2** Cyber added from Mar 1 (306 of 365 days) | Premium charge | ~~+$1,530.00~~ | $1,530.00 |
| 4 | Card payment (Stripe) | Payment | −$1,530.00 | $0.00 |
| 5 | **T3** Cyber's start corrected to Feb 22: old charge taken back | Premium reversal | −$1,530.00 | −$1,530.00 |
| 6 | **T3** Cyber charged again from Feb 22 (313 of 365 days) | Premium charge | +$1,565.00 | $35.00 |
| 7 | Card payment (Stripe) | Payment | −$35.00 | $0.00 |
| 8 | **T4** Cancelled Jul 1: unused General Liability returned (184 days) | Return premium | −$1,840.00 | −$1,840.00 |
| 9 | **T4** Unused Cyber returned (184 days) | Return premium | −$920.00 | −$2,760.00 |
| 10 | Refund to the card (Stripe) | Refund | +$2,760.00 | $0.00 |

<details>
<summary><b>Why is the correction exactly $35.00?</b> (the three sentences the broker would say)</summary>

1. Cyber costs $1,825.00 a year on a 365-day term, so $5.00 a day.
2. Moving the start from Mar 1 to Feb 22 adds 7 covered days: 313 instead of 306, so the right charge is $1,565.00 instead of $1,530.00.
3. We never edit the old charge. We reverse it and post the new one, so the customer sees both and owes the $35.00 difference.

Rule of thumb: every day earlier adds $5.00, and every day later takes $5.00 off.

</details>

---

## Features

<table>
<tr>
<td width="50%" valign="top">

### For the broker

- **Book view:** every policy with balance, premium, live coverage and last activity, plus KPIs and search
- **Issue a policy** for a new customer, with a live premium preview. A policyholder login is created automatically
- **Add coverage** (Cyber) from any date in the term
- **Correct an effective date** with a reversal and a new charge, never an edit
- **Remove Cyber** mid-term: its charge is reversed and re-billed for the days it was in force; the credit waits for Refund credit
- **Change General Liability's limits** mid-term, $1M/$2M or $2M/$4M: the stretch's charge is reversed and re-billed at the old limits up to the date and the new ones from it
- **Renew** into the next term: a new linked policy with the coverages and limits in force on the last day, re-rated for its own 365 or 366 days, with its own balance and declarations
- **Cancel** pro-rata, or short-rate when the insured asked: 90% of the unused premium comes back and at least 25% of each charge stays earned. The return premium and the refund are computed and sent
- **Reinstate** a cancelled policy: the cancellation is undone line by line, the coverages come back for their original dates, and what was refunded is due again
- **Payments and refunds** with their Stripe IDs, each linked to the Stripe test dashboard
- **Refund credit**, **Retry refund**, and **Cancel pending payment** for a stuck bank debit
- **Copy payment link**: the policyholder's policy page. Signed out, they sign in and land on it
- **Preview, then confirm** on every money action
- **Trace drawer** on every statement line, and the policyholder's statement as a PDF
- **Statement as recorded** after any earlier transaction (T1, T2, …): the lines, balance and "reversed by" exactly as they stood then, so "what did we bill on Dec 17?" has an answer
- **Timeline** of every transaction: effective and recorded dates, who, the net, and the PDF it produced
- **Integration log** of every Stripe and Mailtrap call, with **Replay**
- **Stripe reconciliation:** every payment and refund checked against Stripe (status, amount, the ledger lines it should have posted); a missed webhook is repaired with one click, the webhook's own way
- **Earned premium report:** policy premium, earned and unearned for the whole book as of any date, each figure with its formula. It opens inside the book's terms, with the quarter starts one click away
- **Journal:** the ledger as double entry. Every line is one journal entry, read from its sign: Premium receivable against Cash at Stripe for money, against Unearned premium for premium. Each policy's earning moves unearned to earned as of any date, and the trial balance shows debits equal to credits. Each account ties out with another screen: receivable with the policy balances, earned and unearned with the earned premium report, cash with Stripe through reconciliation
- **Card disputes:** when a cardholder disputes a payment, Stripe takes the money back and Coverline posts a `dispute` line, so it is due again. The broker submits evidence or accepts the dispute from the policy's payments; if the dispute is won, the money comes back as a `dispute_reversal`. Reconciliation checks every dispute against Stripe, and refunds skip a payment Stripe will no longer refund
- **Rating worksheet:** the broker enters the insured's annual revenue when issuing, and each coverage is rated on it: revenue ÷ $1,000 × rate × limit factor, or the minimum premium. The new-policy form shows the worksheet line as you type; the declarations PDF and the trace drawer show it for every charge
- **Reports** in the header holds the earned premium report, the journal, commissions and reconciliation as tabs
- **Commission report:** 15% of the premium every transaction wrote. Returned premium takes its share back as a chargeback, and a reinstatement pays it again
- **Documents** tab: PDFs, email status, **Check emails**, **Resend**
- **Certificates of insurance:** proof of coverage for a customer or landlord, with additional insured on General Liability. Each has a public link that tells the holder whether the policy still matches it, or was changed, cancelled or expired
- **Change requests** from policyholders, oldest first on the home page. **Use in Email to action** turns one into a pre-filled form, and confirming the change closes it. Otherwise **Mark done** or **Decline** with a note the customer reads
- **Email to action** (AI): a note becomes a pre-filled form: add coverage, a correction, a limit change, removing Cyber or a cancellation
- **Demo scenarios**: one click makes a fresh policy in a golden state (paid in full, correction with $35.00 due or credit, limits raised, cancelled and refunded) through the real actions and Stripe test cards

</td>
<td width="50%" valign="top">

### For the policyholder

- **My policies:** amount due with Pay buttons, coverage in plain words, latest document
- **Pay by card** with Stripe Checkout. The return page asks Stripe itself, so a late webhook never leaves the payment waiting
- **Pay by bank** (US ACH), with pending shown honestly and never counted as paid. The page updates by itself when it clears or fails
- **History** in plain words: what changed, why, and when it took effect vs when it was recorded
- **Statement** in plain words, never internal codes, with a running balance. A charge replaced by a correction, a limit change or a removal stays on it, struck through and marked replaced. **Download statement (PDF)** gives the same lines, formulas and balances as of that moment
- **"Why this amount?"** on every line: the formula in words
- **Explain my bill** (AI): a short explanation that is checked against the statement before it is shown
- **Documents:** declarations, endorsements and cancellation notice as PDFs, the same bytes that were emailed
- **Certificates of insurance, self-serve:** type who needs proof of insurance, get the PDF in seconds, and send them its link so they can check it later
- **Ask for a change** in their own words and follow it: waiting, done or declined, with the broker's answer
- **Works on a phone:** the header folds into two rows, tab bars scroll, and statement lines stack, so nothing overflows sideways (the broker's screens too)

</td>
</tr>
</table>

---

## How it works

### Architecture

```mermaid
flowchart LR
    subgraph People
        B(["Broker"])
        P(["Policyholder"])
    end

    subgraph Vercel["Next.js 16 on Vercel"]
        PX["proxy.ts<br/>role guard"]
        SA["Server Actions<br/>Zod-validated input"]
        RH["Route handlers<br/>Stripe webhook · PDFs"]
        SV["Services<br/>policy · payment · refund<br/>document · email · event · ai"]
        EN["Policy engine<br/>pure functions, no I/O"]
    end

    DB[("Neon Postgres<br/>append-only ledger")]
    ST["Stripe<br/>test mode"]
    MT["Mailtrap<br/>Email Sandbox"]
    OR["OpenRouter<br/>optional AI"]

    B --> PX
    P --> PX
    PX --> SA --> SV
    SV --> EN
    SV <--> DB
    SV -- "after commit" --> ST
    SV -- "after commit, then read back" --> MT
    SV -. "fills a form, never money" .-> OR
    ST -- "signed webhooks" --> RH --> SV

    classDef engine fill:#e8a33d,stroke:#b37a22,color:#16201f
    classDef ext fill:#155a52,stroke:#0f403a,color:#ffffff
    class EN engine
    class ST,MT,OR ext
```

**The layer rule.** Pages and actions call services. Services call the engine and the integrations. The engine (`src/domain`) calls nothing: no database, no network, no clock, no environment variables. "Today" is passed in as an argument, and an ESLint rule fails `npm run lint`, and so CI, if the engine imports anything outside itself. That is why the money math can be tested exhaustively in milliseconds.

### Policy lifecycle

```mermaid
flowchart LR
    I(["Issue<br/>T1: charge GL, optional Cyber"]) --> A{{"Active"}}
    A --> AC["Add Cyber<br/>pro-rata charge from any date"] --> A
    A --> CO["Correct Cyber's start<br/>reverse + re-charge"] --> A
    A --> X["Cancel<br/>return premium + refund"] --> Z(["Cancelled"])

    classDef state fill:#155a52,stroke:#0f403a,color:#ffffff
    class A,Z state
```

Each change is a numbered **transaction** (`CVL-2027-000001-T3`) with an **effective date** (when it counts in the real world) and a **recorded date** (when we learned about it). The math uses the effective date. The history shows both.

### Anatomy of a money action

Every action that moves money follows the same shape. Here is the Feb 22 correction:

```mermaid
sequenceDiagram
    autonumber
    actor Broker
    participant UI as Policy page
    participant S as Policy service
    participant E as Engine (pure)
    participant DB as Postgres
    participant M as Mailtrap

    Broker->>UI: Correct Cyber to Feb 22, then Preview
    UI->>S: previewCorrection
    S->>DB: read the policy state
    S->>E: planCorrection(state, Feb 22)
    E-->>UI: reverse 1,530.00 and charge 1,565.00, net +35.00
    Note over UI: the preview writes nothing

    Broker->>UI: Confirm and post (expected net +35.00)
    UI->>S: correctEffectiveDate
    rect rgba(21, 90, 82, 0.12)
        Note over S,DB: one database transaction
        S->>DB: select the policy row for update (lock)
        S->>E: planCorrection again, under the lock
        alt the net differs from the preview
            S-->>UI: Policy changed, preview again (nothing written)
        else the net matches
            S->>DB: write T3, the new coverage, 2 ledger lines, the endorsement PDF
        end
    end
    S->>M: email the endorsement PDF (after commit)
    S->>DB: log the outbound call
```

Two brokers clicking at the same moment can't double-post. The second waits on the lock and re-plans against what the first one wrote. If its preview no longer matches, or the coverage it was correcting has just been replaced, it is refused with "Policy changed, preview again." A second cancellation is refused because the policy is no longer active.

### How a Stripe webhook is applied

```mermaid
sequenceDiagram
    autonumber
    participant Stripe
    participant W as Webhook route
    participant S as Event service
    participant DB as Postgres

    Stripe->>W: event, raw body and signature
    W->>W: verify the signature on the raw body
    alt bad signature
        W-->>Stripe: 400, nothing stored
    end
    W->>S: handle the verified event
    S->>Stripe: retrieve the object fresh (never trust the event body)
    rect rgba(21, 90, 82, 0.12)
        Note over S,DB: one database transaction
        S->>DB: insert the event (a repeat only counts another delivery)
        S->>DB: find our payment or refund by Stripe ID, else metadata
        S->>DB: lock the policy row
        S->>DB: compare-and-set the status, forward only
        S->>DB: post the ledger line if due (a unique index refuses a second one)
    end
    S-->>Stripe: 200 with an outcome: processed, already_applied, ignored_*
    Note over Stripe,S: on any error: roll back, store the error, return 500 so Stripe retries
```

The same apply functions run when Coverline asks Stripe itself: the card return page while a payment is still open, and "Repair from Stripe" on the reconciliation page. Whichever arrives second, the webhook or the read, finds the work done (`already_applied`).

### Payment and refund states

<table>
<tr>
<td width="50%" valign="top">

```mermaid
stateDiagram-v2
    [*] --> open: our row first, then Stripe
    open --> pending: bank debit processing
    open --> succeeded: card paid
    open --> canceled: checkout expired
    pending --> succeeded: debit settles
    pending --> failed: insufficient funds
    pending --> canceled: broker cancels
    failed --> succeeded: same PaymentIntent
    succeeded --> [*]: posts the payment line
```

**Payments.** Only `succeeded` touches the ledger. A pending debit is shown and held back from "pay now", but it is never counted as paid.

</td>
<td width="50%" valign="top">

```mermaid
stateDiagram-v2
    [*] --> pending: our row first, then Stripe
    pending --> succeeded: posts the refund line
    pending --> failed: nothing posts
    succeeded --> failed: posts a refund reversal
    failed --> [*]: credit is back, refund again
```

**Refunds.** Stripe's `succeeded` is not final for a refund. If it later says `failed`, a `refund_reversal` undoes the line and the credit comes back for a new refund with a new idempotency key.

</td>
</tr>
</table>

<details>
<summary><b>Data model</b> (14 tables)</summary>

```mermaid
erDiagram
    CUSTOMERS ||--o{ POLICIES : holds
    CUSTOMERS ||--o| USERS : "signs in as"
    POLICIES ||--|{ POLICY_TRANSACTIONS : "T1 to Tn"
    POLICY_TRANSACTIONS ||--o{ COVERAGES : creates
    POLICY_TRANSACTIONS ||--o{ COVERAGES : supersedes
    POLICIES ||--o{ LEDGER_ENTRIES : statement
    POLICY_TRANSACTIONS ||--o{ LEDGER_ENTRIES : posts
    COVERAGES ||--o{ LEDGER_ENTRIES : "one charge, at most one return"
    POLICIES ||--o{ PAYMENTS : "paid by"
    PAYMENTS ||--o| LEDGER_ENTRIES : "one line once succeeded"
    PAYMENTS ||--o{ REFUNDS : "refunded from"
    REFUNDS ||--o{ LEDGER_ENTRIES : "refund, then maybe a reversal"
    POLICY_TRANSACTIONS ||--o{ DOCUMENTS : renders
    POLICIES ||--o{ CERTIFICATES : "proof of coverage"
    DOCUMENTS ||--o{ EMAIL_MESSAGES : "emailed as"
    INTEGRATION_EVENTS }o--o| PAYMENTS : about
    INTEGRATION_EVENTS }o--o| REFUNDS : about
    INTEGRATION_EVENTS }o--o| EMAIL_MESSAGES : about
    AI_SUGGESTIONS }o--o| POLICY_TRANSACTIONS : "confirmed as"
    POLICIES ||--o{ CHANGE_REQUESTS : "asked for by the policyholder"
    CHANGE_REQUESTS |o--o{ AI_SUGGESTIONS : "read by Email to action"
    CHANGE_REQUESTS }o--o| POLICY_TRANSACTIONS : "done as"

    LEDGER_ENTRIES {
        bigint seq "global posting order"
        ledger_type type "charge, reversal, return, payment, refund, refund_reversal"
        bigint amount_cents "signed, never zero"
        date effective_date
        timestamptz posted_at
        jsonb calc "annual, covered days, term days, from, to"
        text description "plain English"
        uuid reverses_entry_id "unique: a line is reversed once"
    }
    PAYMENTS {
        text display_id "PAY-000001"
        payment_status status "open, pending, succeeded, failed, canceled"
        bigint amount_cents "fixed when the payment starts"
        text stripe_payment_intent_id
    }
    INTEGRATION_EVENTS {
        provider provider "stripe, mailtrap"
        direction direction "inbound, outbound"
        text external_id "unique per provider and direction"
        int delivery_count "above 1 means a duplicate"
        event_outcome outcome
    }
```

</details>

---

## Money rules

| Rule | In practice |
| --- | --- |
| **Integer cents everywhere** | $35.00 is `3500`. There are no floats in money math, because 0.1 + 0.2 ≠ 0.3 in floating point. Formatting happens only at the UI edge |
| **One formula** | `amount = roundHalfUp(annualPremiumCents × coveredDays ÷ termDays)`, done in integers |
| **Real day counts** | Dates are `YYYY-MM-DD` with UTC math. The start date counts and the end date does not. `termDays` is 365, or 366 when the term includes Feb 29. Every term is 12 months and its end date is derived, never typed |
| **Append-only ledger** | A database trigger refuses `UPDATE` and `DELETE`. A mistake is fixed with a new line, so history can't be rewritten |
| **One sign convention** | Positive means the customer owes more (charge, refund). Negative means they owe less (reversal, return premium, payment, refund reversal). The balance is the sum of all lines |
| **Corrections reverse and re-charge** | The old charge is reversed in full and a new coverage row is charged. A second correction reverses the first correction's charge |
| **Only succeeded money counts** | A payment posts only when the PaymentIntent, fetched fresh from Stripe, is `succeeded`. Pending and failed payments never touch the ledger |
| **Cancellation: pro-rata or short-rate** | Per coverage: `earned = proRata(annual, usedDays, termDays)` and `return = −(charged − earned)`. When the insured asked, short-rate returns 90% of that, never leaving less than 25% of the charge earned. Cancelling is refused while a payment is pending |
| **Refunds send real credit only** | Refundable credit = credit − refunds still pending. The money comes from the succeeded payment with the most left unrefunded, and never from a pending or failed one |
| **Preview, then confirm** | The confirm step re-plans under a lock and refuses if the result differs from what the broker saw |
| **AI never touches money** | It fills a form. The engine computes and the broker confirms |

Every planned line carries its `calc` (annual premium, covered days, term days, from, to) and a plain-English description. That is what the trace drawer and "Why this amount?" read.

---

## Integrations

Two external services, both in sandbox mode, carry the workflow end to end:

| Service | Mode | What it does in Coverline | Status |
| --- | --- | --- | --- |
| **Stripe** | Test mode, US sandbox, API `2026-11-18.endive`, `stripe` 23 | Customers, card payments (Checkout), bank payments (ACH PaymentIntents), refunds, card disputes, 13 webhook events | **Live sandbox** |
| **Mailtrap** | Email Sandbox, `mailtrap` 6 | Emails the declarations, endorsement and cancellation PDFs, then reads the sandbox back by API to confirm each one landed (`captured`) | **Live sandbox** |
| OpenRouter | Real API, JSON-schema output | Email to action and Explain my bill | Optional extra |
| Rating | In-app `RATING_V2` | Rates each coverage on the insured's annual revenue: GL $1.46 and Cyber $0.73 per $1,000, minimums $1,000.00 and $750.00 | Simulated |
| Underwriting | None | Every application is approved | Simulated |
| PDFs | In-app `@react-pdf/renderer` | Rendered once, stored, attached to the email and served for download, so the document never changes after the fact | In-app |

<details>
<summary><b>Stripe test inputs</b></summary>

| Input | Result |
| --- | --- |
| Card `4242 4242 4242 4242` | Succeeds |
| Card `4000 0000 0000 5126` | The charge succeeds. Its refund first reports `succeeded`, then `failed` a few minutes later, and Coverline posts a `refund_reversal` |
| Demo scenario "Card payment disputed" | The Cyber payment uses Stripe's dispute test card (`pm_card_createDispute`): Stripe disputes it at once and withdraws $1,530.00, so Coverline posts a `dispute` line and it is due again. On the policy, **Submit evidence** with the text `winning_evidence` wins it in a few seconds (Stripe reinstates the funds and Coverline posts the `dispute_reversal`); `losing_evidence` or **Accept dispute** loses it |
| Pay by bank, "Succeeds" | Pending first, then settles by webhook about 15 s later |
| Pay by bank, "Stays pending" | Stays pending until the broker cancels it |
| Pay by bank, "Insufficient funds" | Fails by webhook with Stripe's reason, and nothing posts. Stripe's sandbox sends the failure anywhere from 15 seconds to about 20 minutes later (both seen during the build); until then the payment shows as pending |

</details>

### Sandbox evidence

From the deployed app's own runs, in [docs/evidence/](docs/evidence/):

| Evidence | What it shows |
| --- | --- |
| [Stripe: refund](docs/evidence/stripe-refund.jpg) | The $3,650.00 card payment for CVL-2027-000010, partly refunded: "Successfully refunded $2,760.00", the same refund the cancellation posted |
| [Stripe: card dispute](docs/evidence/stripe-dispute.jpg) | Kite Hill's $6,570.00 payment, disputed as fraudulent and waiting for a response, as Coverline shows it |
| [Stripe: webhook endpoint](docs/evidence/stripe-webhook-endpoint.jpg) | The production endpoint on API `2026-11-18.endive`, listening to 13 events: 66 deliveries, 0 failed |
| [Mailtrap: sandbox](docs/evidence/mailtrap-sandbox.jpg) | The cancellation notice for CVL-2027-000010-T4 with its PDF attached, next to the other emails Coverline sent |
| [Integration log](docs/evidence/integration-log.json) | All 101 integration events from production (`npm run evidence:export`, client secrets redacted): 61 processed, 15 already applied, 25 ignored as unknown, 0 errors |

"Ignored as unknown" is a webhook for a payment this database doesn't hold, for example one made from a dev database that shares the Stripe sandbox. It is recorded and answered 200, and nothing posts.

---

## Guarantees and where they are enforced

Rules that matter are enforced as low in the stack as possible, so a bug in one layer can't break them.

| Guarantee | Enforced by |
| --- | --- |
| Ledger history can't be rewritten | Postgres trigger on `ledger_entries` refusing `UPDATE` and `DELETE` |
| A coverage has exactly one charge and at most one return premium | Partial unique indexes `one_charge_per_coverage` and `one_return_per_coverage` |
| A line can be reversed only once | Unique `reverses_entry_id` |
| A payment or refund posts once, however many webhooks arrive | Event de-duplication on `(provider, direction, external_id)`, compare-and-set status, and partial unique indexes per payment and refund |
| Two people acting at once can't double-post | `select … for update` on the policy row, plus the expected net (and expected refund) from the preview |
| A retried Stripe call doesn't charge or refund twice | Idempotency key `displayId:action:rowUuid`. Our row is written before the call, with its ID in `metadata` |
| A deliberate new refund isn't swallowed by an old key | A new refund row and a new key; Retry reuses the key only for a call Stripe never answered |
| No external call is made inside a transaction | Stripe and Mailtrap run after commit, are awaited, and are logged as `outbound` events |
| The money engine stays pure | ESLint `no-restricted-imports` on `src/domain`, and "today" is an argument |
| A refused action doesn't burn a display ID | Postgres sequences, taken only after validation passes |
| The AI can't post money | The AI's output only fills form fields. Its quote must appear in the note, its date must fall inside the term, and in Explain my bill every dollar amount must appear in the input |

---

## Testing

```text
src/domain/__tests__       133 tests   engine + money + rating + earned premium + commission + journal: every golden number, exact to the cent
src/lib/__tests__           21 tests   formatting (cents, signs, UTC dates, rating worksheet lines, Stripe dashboard links)
src/server/**/__tests__    202 tests   services on a real Postgres 18 (Docker); Stripe, Mailtrap and OpenRouter faked at the boundary
```

CI (GitHub Actions, `.github/workflows/ci.yml`) runs typecheck, lint and every test, services included on a Postgres 18 container, on each push to `main` and each pull request.

The spec's **golden numbers** are asserted exactly. A few of them:

| Case | Expected |
| --- | --- |
| Cyber from 2027-03-01 | 306 days, charge 153000 |
| Cyber corrected to 2027-02-22 | lines −153000, +156500, net +3500 |
| Cancel 2027-07-01, fully paid | GL −184000, Cyber −92000, refund 276000 |
| Corrected to Mar 8, credit not refunded, then cancel Jul 1 | refund 279500 |
| Credit 3500 with a 3500 refund already pending | nothing to refund |
| Leap term: 182500 × 306 ÷ 366 | 152582 |
| Refund allocation, payments 365000 / 153000, refund 400000 | 365000, then 35000 |
| Full statement | 10 lines, running balance ends at 0 |
| **Rounding property:** every cancel date in a 365-day and a 366-day term | charged − returned = earned, every time |
| **Earned premium property:** every day of a 365-day and a 366-day term | unearned as of that day = what a cancellation that day returns |

Service tests run against a real Postgres, not mocks, so the trigger, the partial unique indexes and the row locks are exercised for real. Dedicated tests write straight to the database to prove the trigger refuses `UPDATE`/`DELETE` and the indexes refuse a second charge, payment line or reversal, and another holds a policy lock open to prove a second action waits. The tests are written test-first, one red-to-green slice at a time, with expected values taken from the spec rather than computed by the code under test.

---

## Project structure

```text
src/
  app/                  pages (broker/*, account/*, login) and route handlers (Stripe webhook, PDF download)
  components/           StatementTable, TraceDrawer, MoneyDialog, MoneyPreview, PolicyTimeline, AmountDue, …
  domain/               the pure policy engine: dates, money, rating, engine (plan issue, add, correct, cancel)
  server/
    db/                 Drizzle schema, client, seed, reset, evidence export
    services/           policy, payment, refund, document, email, event, trace, account, scenario, ai
    integrations/       stripe, mailtrap, openrouter (thin, typed gateways)
    actions/            Server Actions: validate with Zod, check the session and ownership, call a service
    auth/               iron-session, guards
  pdf/                  Declarations, Endorsement, CancellationNotice
  proxy.ts              /broker/* is broker only, /account/* is policyholder only
drizzle/                migrations, incl. the append-only trigger and display-ID sequences
docs/                   SPEC.md, decision-log.md, PROMPTS.md, evidence/ (sandbox proof), screenshots/
design-system/          logo, IBM Plex fonts, color tokens
```

---

## Run it locally

**Prerequisites:** Node 22 or later, Docker (for the service tests), the [Stripe CLI](https://docs.stripe.com/stripe-cli), a Neon database, a Stripe sandbox set to **United States**, and a Mailtrap Email Sandbox.

```bash
npm install
cp .env.example .env.local   # fill in Neon, the Stripe test key and the Mailtrap sandbox; OpenRouter is optional

npm run db:migrate           # migrations, incl. the append-only trigger and display-ID sequences
npm run db:seed              # demo users, Acme Robotics + CVL-2027-000001, six more customers in different states; skips what is already there
npm run stripe:listen        # second terminal: copy the printed whsec_ into STRIPE_WEBHOOK_SECRET
npm run dev                  # http://localhost:3000
```

```bash
npm run test:db              # Postgres 18 in Docker on 127.0.0.1:54329, used only by the service tests
npm test                     # 356 tests
npm run typecheck && npm run lint
```

| Command | What it does |
| --- | --- |
| `npm run db:reset` | Empties the database and seeds it again. It refuses unless `NEON_BRANCH=dev` |
| `npm run evidence:export` | Writes the integration log to `docs/evidence/integration-log.json` |
| `npm run db:generate` | Generates a migration from the Drizzle schema |

- With `MAILTRAP_API_TOKEN` unset, emails are recorded as failed ("Mailtrap not configured") and everything else works.
- With `OPENROUTER_API_KEY` unset, the AI buttons are hidden.

---

## What I simplified, and what comes next

| Simplified | Why | Next step |
| --- | --- | --- |
| Short-rate is one flat rule (90% back, 25% minimum earned), not a state's short-rate table | It is the common approximation and stays explainable line by line | The table by days in force, per state and product. Only `shortRateReturn` in the engine changes |
| One payment for the full amount, no installments | Keeps "amount due" unambiguous | A billing schedule, where each installment is a receivable and payments apply oldest first |
| No taxes or fees | State premium taxes vary by state and line | New ledger line types (`tax`, `fee`), so premium math stays untouched |
| One product, rated on revenue only | Rating isn't the point of Track 1; one exposure keeps the worksheet one line | Rates per state and class, and a year-end premium audit against audited revenue; each coverage row already stores the rating version it was priced with |
| Each policy has its own balance | Matches how a statement is read | A customer-level account across policies |
| Side effects run after commit in the same request | Enough at this volume, and every call is logged | An outbox table and a queue for emails, refunds and webhooks |
| A signed single-column ledger; double entry is derived (the Journal page), not stored | One posting rule keeps the books and every statement from drifting apart | Store each journal entry with its line in the same transaction, and add accounts for taxes, commission payable and a refunds-in-transit clearing account |
| Reconciliation runs when the broker clicks it | One Stripe read per row is cheap at this size, and a person decides each repair | A scheduled run that alerts on a mismatch, and matching Stripe balance transactions to payouts |
| 12-month terms only; the end date is derived, never entered | `annual × covered days ÷ term days` only holds for a 12-month term | Short and long terms rated as `annual × days ÷ 365`, with the term length stored on the policy |
| Only the Cyber add-on's effective date can be corrected | General Liability always starts on the term start, so moving it means a different term | Correcting the term itself: cancel flat and reissue, linked as one change |
| Only reinstatement after cancellation, at any time and without a lapse; no cancelling while a payment is pending, no reinstating while a refund is | Each would need a rule for money that is already moving | A reinstatement window and reinstatement with a lapse in coverage, and a cancellation that waits for, or cancels, the pending payment |
| A card dispute is answered with one text box; one dispute per payment | Stripe decides the dispute; the ledger only follows the money it moved | Upload the declarations and the emailed notices to Stripe as evidence files. ACH returns post the same way, as a line that makes the payment due again |
| New business always makes a new customer; only a renewal gives a customer a second policy | The policyholder login is the customer's email | Issuing new business to an existing customer, which also makes the customer-level account above useful |

**Out of scope:** claims, underwriting, and ACH returns (a bank payment taken back after it succeeded). Commissions exist only as a report at a flat 15%: there are no producer splits or commission payouts.

---

## AI features

Two optional helpers run on OpenRouter, built on one rule: **the AI never calculates or posts money.** It can fill in a form, or explain numbers that already exist, and nothing more.

| Helper | Who uses it | What the model sees | What it can do | Guardrails |
| --- | --- | --- | --- | --- |
| **Email to action** | Broker | The note pasted in (or a policyholder's change request), plus the policy's term, its coverages and today's date | Pre-fill the add-coverage, correction, limit-change, Cyber-removal or cancellation form | The quote it gives must appear word for word in the note. The date must fall inside the term. The action must be possible on this policy |
| **Explain my bill** | Policyholder | Only the statement lines and how each was calculated: no names, IDs or Stripe data | Write 3 to 5 plain sentences about the balance | Every dollar amount in the answer must appear in the input, otherwise a standard explanation is shown instead |

```mermaid
flowchart LR
    N["Broker's note"] --> M["Model<br/>JSON schema · temperature 0 · 10 s limit"]
    M --> V{"Zod + checks<br/>quote in the note?<br/>date in the term?"}
    V -- "fails" --> F["Nothing filled in<br/>the broker uses the form"]
    V -- "passes" --> D["Dialog pre-filled"]
    D --> P["Engine computes<br/>the preview"]
    P --> C(["Broker confirms"])

    classDef human fill:#155a52,stroke:#0f403a,color:#ffffff
    classDef engine fill:#e8a33d,stroke:#b37a22,color:#16201f
    class C human
    class P engine
```

- Every reply is validated with Zod. A timeout, an error or a reply that breaks the schema falls back to the normal flow.
- Every call is logged in `ai_suggestions` with its input, output, model, latency and status: `suggested`, `rejected`, `failed`, then `accepted` or `edited` once the broker confirms. It is also an outbound row in the integration log, like every Stripe and Mailtrap call: `error`, with the cause, when no usable reply came back.
- A transaction that started from a suggestion is labelled "AI suggested, broker confirmed" on the timeline.
- With no `OPENROUTER_API_KEY`, the AI buttons are hidden and every flow works the same.

---

<div align="center">
<sub>Built for Corgi's work trial · Track 1: Policy administration · test mode only, no real money moves</sub>
</div>
