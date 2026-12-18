# Sandbox integration evidence

Coverline runs on two external sandboxes: **Stripe** (test mode, US sandbox, API `2026-11-18.endive`) and the **Mailtrap Email Sandbox**. Everything here comes from the deployed app at https://coverline-beta.vercel.app.

| File | What it shows |
| --- | --- |
| [integration-log.json](integration-log.json) | All 101 integration events from production, oldest first, each with the payment, refund or email it belongs to: 61 processed, 15 already applied, 25 ignored as unknown, 0 errors. Client secrets are redacted (`npm run evidence:export`) |
| [stripe-refund.jpg](stripe-refund.jpg) | Cancelling CVL-2027-000010 on Jul 1 returned $2,760.00, refunded through Stripe against the $3,650.00 card payment |
| [stripe-dispute.jpg](stripe-dispute.jpg) | Kite Hill's $6,570.00 card payment, disputed as fraudulent; Coverline posted it as due again and shows Submit evidence / Accept dispute |
| [stripe-webhook-endpoint.jpg](stripe-webhook-endpoint.jpg) | The production webhook endpoint: 13 events, 66 deliveries, 0 failed |
| [mailtrap-sandbox.jpg](mailtrap-sandbox.jpg) | The cancellation notice for CVL-2027-000010-T4 with its PDF attached, among the other emails Coverline sent |

"Already applied" is a webhook that arrived after the action had already applied Stripe's answer, so it posted nothing. "Ignored as unknown" is a webhook for a payment this database doesn't hold, such as one made from the dev database, which shares the Stripe sandbox. Both are recorded and answered 200.

## Stripe: the cancellation refund

![Stripe payment page: $3,650.00 USD, partial refund, successfully refunded $2,760.00](stripe-refund.jpg)

## Stripe: a card dispute

![Stripe payment page: $6,570.00 USD disputed as fraudulent, 8 days to respond](stripe-dispute.jpg)

## Stripe: the webhook endpoint

![Stripe Workbench: the production webhook endpoint, 66 event deliveries and 0 failed](stripe-webhook-endpoint.jpg)

## Mailtrap: the emails and their PDFs

![Mailtrap Email Sandbox: the cancellation notice for CVL-2027-000010-T4 with one attachment](mailtrap-sandbox.jpg)

## In the app

The same records, seen from Coverline: the [integration log](../screenshots/integration-log.jpg) and [Stripe reconciliation](../screenshots/reconciliation.jpg), where every payment, refund and dispute ties out.
