// Service seam: real Postgres, fake Stripe, fake Mailtrap sandbox. Subjects and statuses from SPEC "Mailtrap Email Sandbox".
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { getDocumentForViewer } from "@/server/services/documentService";
import { checkEmails, resendEmail } from "@/server/services/emailService";
import { handleStripeEvent, listIntegrationEvents } from "@/server/services/eventService";
import { startCardPayment } from "@/server/services/paymentService";
import { addCoverage, cancelPolicy, correctEffectiveDate, getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { fakeMailer } from "@/server/test/fakeMailer";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";
import { pdfText } from "@/server/test/pdfText";
import { statementForViewer } from "@/server/services/statementService";

const SUBJECT = "Your policy CVL-2027-000001 is active [CVL-2027-000001-T1]";
const newco = { customer: { legalName: "Newco Robotics Inc.", email: "founder@newco.test", city: "Oakland", state: "CA" }, termStartDate: "2027-01-01", annualRevenueCents: DEMO_REVENUE_CENTS, includeCyber: true, expectedNetCents: 547500 };
const broker = { role: "broker" as const, customerId: null };

let brokerId: string;

beforeEach(async () => {
  await truncateAll(db);
  const [row] = await db.insert(users).values({ email: "broker@coverline.test", passwordHash: await hash(DEMO_PASSWORD, 4), role: "broker", name: "Jordan Lee" }).returning();
  brokerId = row.id;
});

describe("declarations at T1", () => {
  it("renders the PDF once, stores it, and emails those bytes to the policyholder through the sandbox", async () => {
    const mailer = fakeMailer();
    const { policyId } = await issuePolicy(newco, brokerId, { stripe: fakeStripe(), mailer });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.documents).toMatchObject([
      {
        displayId: "DOC-000001",
        kind: "declarations",
        fileName: "CVL-2027-000001-declarations.pdf",
        transactionDisplayId: "CVL-2027-000001-T1",
        email: { toEmail: "founder@newco.test", subject: SUBJECT, status: "sent", mailtrapMessageId: "mt_1", error: null },
      },
    ]);
    const stored = await getDocumentForViewer(ws.documents[0].id, broker);
    expect(stored!.pdf.subarray(0, 5).toString()).toBe("%PDF-");

    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({
      from: { email: "policies@coverline.test" },
      to: [{ email: "founder@newco.test", name: "Newco Robotics Inc." }],
      subject: SUBJECT,
      attachments: [{ filename: "CVL-2027-000001-declarations.pdf", disposition: "attachment" }],
    });
    expect(Buffer.compare(mailer.sent[0].attachments[0].content as Buffer, stored!.pdf)).toBe(0); // the stored bytes, never a re-render

    expect(await listIntegrationEvents({ provider: "mailtrap" })).toMatchObject([
      { direction: "outbound", type: "POST /api/send/5101991", externalId: "mt_1", outcome: "processed", link: { label: SUBJECT, policyId } },
    ]);
  });

  it("shows how each annual premium was rated from the insured's revenue, the minimum included", async () => {
    const { policyId } = await issuePolicy({ ...newco, annualRevenueCents: 30_000_000, expectedNetCents: 175000 }, brokerId, { stripe: fakeStripe(), mailer: null });
    const text = await pdfText((await getDocumentForViewer((await getPolicyWorkspace(policyId))!.documents[0].id, broker))!.pdf);

    expect(text).toContain("Rated on annual revenue of $300,000");
    expect(text).toContain("General Liability: $300,000 ÷ $1,000 × $1.46 = $438.00, minimum $1,000.00 applies");
    expect(text).toContain("Cyber Liability: $300,000 ÷ $1,000 × $0.73 = $219.00, minimum $750.00 applies");
  });

  it("with no Mailtrap token nothing is sent: the email is failed with 'Mailtrap not configured' and the policy is still issued", async () => {
    const { policyId } = await issuePolicy(newco, brokerId, { stripe: fakeStripe(), mailer: null });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.policy.status).toBe("active");
    expect(ws.documents).toMatchObject([{ displayId: "DOC-000001", email: { status: "failed", error: "Mailtrap not configured", mailtrapMessageId: null } }]);
    expect(await listIntegrationEvents({ provider: "mailtrap" })).toEqual([]); // no call was made
  });

  it("a send Mailtrap refuses is failed with its reason, logged, and not retried", async () => {
    const mailer = fakeMailer();
    mailer.rejectNext("Too many emails per second");
    const { policyId } = await issuePolicy(newco, brokerId, { stripe: fakeStripe(), mailer });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.documents[0].email).toMatchObject({ status: "failed", error: "Too many emails per second", mailtrapMessageId: null });
    expect(mailer.sent).toHaveLength(0);
    expect(await listIntegrationEvents({ provider: "mailtrap" })).toMatchObject([
      { type: "POST /api/send/5101991", outcome: "error", error: "Too many emails per second", deliveryCount: 1, link: { label: SUBJECT } },
    ]);
  });
});

describe("Resend", () => {
  it("sends a failed email again with the stored PDF; an email that is not failed is not resent", async () => {
    const mailer = fakeMailer();
    mailer.rejectNext("Too many emails per second");
    const { policyId } = await issuePolicy(newco, brokerId, { stripe: fakeStripe(), mailer });
    const ws = (await getPolicyWorkspace(policyId))!;
    const emailId = ws.documents[0].email!.id;

    expect(await resendEmail(emailId, { mailer })).toEqual({ policyId, status: "sent" });
    expect((await getPolicyWorkspace(policyId))!.documents[0].email).toMatchObject({ status: "sent", mailtrapMessageId: "mt_1", error: null });
    const stored = await getDocumentForViewer(ws.documents[0].id, broker);
    expect(Buffer.compare(mailer.sent[0].attachments[0].content as Buffer, stored!.pdf)).toBe(0);

    await expect(resendEmail(emailId, { mailer })).rejects.toThrow("Only a failed email can be resent.");
    expect(mailer.sent).toHaveLength(1);
  });
});

describe("Check emails", () => {
  it("reads the sandbox by transaction ID, matches subject and recipient, marks the email captured and logs the read", async () => {
    const mailer = fakeMailer();
    const { policyId } = await issuePolicy(newco, brokerId, { stripe: fakeStripe(), mailer });

    expect(await checkEmails(policyId, { mailer })).toEqual({ captured: 1, notFound: 0 });
    expect(mailer.searches).toEqual(["CVL-2027-000001-T1"]);
    expect((await getPolicyWorkspace(policyId))!.documents[0].email).toMatchObject({ status: "captured", mailtrapMessageId: "mt_1" });
    const reads = (await listIntegrationEvents({ provider: "mailtrap" })).filter((e) => e.type.startsWith("GET"));
    expect(reads).toMatchObject([
      { direction: "outbound", type: "GET /api/sandboxes/5101991/messages", outcome: "processed", payload: { search: "CVL-2027-000001-T1", captured: 1 }, link: { label: SUBJECT } },
    ]);

    // Nothing is left to confirm, so a second check reads nothing.
    expect(await checkEmails(policyId, { mailer })).toEqual({ captured: 0, notFound: 0 });
    expect(mailer.searches).toHaveLength(1);
  });

  it("an email sent to someone else, or pushed out of the sandbox, stays sent", async () => {
    const mailer = fakeMailer();
    const { policyId } = await issuePolicy(newco, brokerId, { stripe: fakeStripe(), mailer });

    mailer.sandbox[0].to_email = "someone@else.test"; // same subject, another recipient
    expect(await checkEmails(policyId, { mailer })).toEqual({ captured: 0, notFound: 1 });
    mailer.sandbox.length = 0; // the free sandbox keeps only the newest 10
    expect(await checkEmails(policyId, { mailer })).toEqual({ captured: 0, notFound: 1 });
    expect((await getPolicyWorkspace(policyId))!.documents[0].email!.status).toBe("sent");
  });

  it("without a Mailtrap token there is no sandbox to read", async () => {
    const mailer = fakeMailer();
    const { policyId } = await issuePolicy(newco, brokerId, { stripe: fakeStripe(), mailer });
    await expect(checkEmails(policyId, { mailer: null })).rejects.toThrow("Mailtrap is not configured, so the sandbox cannot be read.");
  });
});

describe("download", () => {
  it("the stored PDF goes to the broker and to the policyholder who owns the policy, nobody else", async () => {
    const { policyId } = await issuePolicy(newco, brokerId, { stripe: fakeStripe(), mailer: null });
    const other = await issuePolicy({ ...newco, customer: { legalName: "Other Co", email: "owner@other.test" }, includeCyber: false, expectedNetCents: 365000 }, brokerId, { stripe: fakeStripe(), mailer: null });
    const ws = (await getPolicyWorkspace(policyId))!;
    const otherCustomerId = (await getPolicyWorkspace(other.policyId))!.customer.id;
    const documentId = ws.documents[0].id;

    expect((await getDocumentForViewer(documentId, broker))!.fileName).toBe("CVL-2027-000001-declarations.pdf");
    expect((await getDocumentForViewer(documentId, { role: "policyholder", customerId: ws.customer.id }))!.displayId).toBe("DOC-000001");
    expect(await getDocumentForViewer(documentId, { role: "policyholder", customerId: otherCustomerId })).toBeNull();
    expect(await getDocumentForViewer("not-a-uuid", broker)).toBeNull();
  });
});

describe("endorsements and the cancellation notice (T2 to T4)", () => {
  /** GL from Jan 1 2027 (T1), then Cyber added from Mar 1 (T2, +153000). */
  async function glThenCyber(mailer: ReturnType<typeof fakeMailer>) {
    const stripe = fakeStripe();
    const { policyId } = await issuePolicy({ ...newco, includeCyber: false, expectedNetCents: 365000 }, brokerId, { stripe, mailer });
    await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId, { mailer });
    return { policyId, stripe };
  }
  const textOf = async (documentId: string) => pdfText((await getDocumentForViewer(documentId, broker))!.pdf);

  it("adding coverage (T2) emails an endorsement with the new coverage and its charge", async () => {
    const mailer = fakeMailer();
    const { policyId } = await glThenCyber(mailer);
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.documents.map((d) => [d.displayId, d.kind, d.fileName, d.transactionDisplayId, d.email?.subject, d.email?.status])).toEqual([
      ["DOC-000001", "declarations", "CVL-2027-000001-declarations.pdf", "CVL-2027-000001-T1", SUBJECT, "sent"],
      ["DOC-000002", "endorsement", "CVL-2027-000001-T2-endorsement.pdf", "CVL-2027-000001-T2", "Your policy was updated [CVL-2027-000001-T2]", "sent"],
    ]);
    expect(mailer.sent.map((m) => m.attachments[0].filename)).toEqual(["CVL-2027-000001-declarations.pdf", "CVL-2027-000001-T2-endorsement.pdf"]);
    const text = await textOf(ws.documents[1].id);
    expect(text).toContain("Cyber Liability added from Mar 1, 2027 to Jan 1, 2028");
    expect(text).toContain("Cyber Liability premium, Mar 1 2027 to Jan 1 2028 (306 days)");
    expect(text).toContain("+$1,530.00");
  });

  it("each timeline row links the document its transaction produced", async () => {
    const { policyId } = await glThenCyber(fakeMailer());

    const ws = (await getPolicyWorkspace(policyId))!;
    expect(ws.timeline.map((t) => [t.displayId, t.document])).toEqual([
      ["CVL-2027-000001-T1", { id: ws.documents[0].id, displayId: "DOC-000001", kind: "declarations" }],
      ["CVL-2027-000001-T2", { id: ws.documents[1].id, displayId: "DOC-000002", kind: "endorsement" }],
    ]);
  });

  it("correcting the date (T3) emails an endorsement that shows the old and the new effective date", async () => {
    const mailer = fakeMailer();
    const { policyId } = await glThenCyber(mailer);
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Signed application says Feb 22", expectedNetCents: 3500 }, brokerId, { mailer });
    const doc = (await getPolicyWorkspace(policyId))!.documents[2];

    expect([doc.displayId, doc.kind, doc.transactionDisplayId, doc.email?.subject, doc.email?.status]).toEqual([
      "DOC-000003",
      "endorsement",
      "CVL-2027-000001-T3",
      "A correction to your policy [CVL-2027-000001-T3]",
      "sent",
    ]);
    const text = await textOf(doc.id);
    expect(text).toContain("Cyber Liability's effective date is corrected from Mar 1, 2027 to Feb 22, 2027");
    expect(text).toContain("-$1,530.00"); // the reversal, with an ASCII minus: the built-in font has no "−"
    expect(text).toContain("-($1,825.00 × 306 ÷ 365)"); // its formula carries the minus too
    expect(text).toContain("+$1,565.00");
    expect(text).toContain("+$35.00");
  });

  it("cancelling (T4) emails a cancellation notice with the return premiums and the refund", async () => {
    const mailer = fakeMailer();
    const { policyId, stripe } = await glThenCyber(mailer);
    const customerId = (await getPolicyWorkspace(policyId))!.customer.id;
    const { paymentId } = await startCardPayment({ policyId, customerId }, { stripe, appUrl: "https://coverline.test" });
    const intent = stripe.pay([...stripe.sessions.keys()].at(-1)!);
    await handleStripeEvent(stripeEvent(`evt_${paymentId}`, "payment_intent.succeeded", intent.id), { stripe });

    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Customer closed the business", expectedNetCents: -276000, expectedRefundCents: 276000 }, brokerId, { stripe, mailer });
    const doc = (await getPolicyWorkspace(policyId))!.documents[2];

    expect([doc.kind, doc.fileName, doc.email?.subject, doc.email?.status]).toEqual([
      "cancellation_notice",
      "CVL-2027-000001-T3-cancellation-notice.pdf",
      "Your policy was cancelled [CVL-2027-000001-T3]",
      "sent",
    ]);
    const text = await textOf(doc.id);
    expect(text).toContain("Your policy is cancelled, effective Jul 1, 2027.");
    expect(text).toContain("General Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days)");
    expect(text).toContain("-$1,840.00");
    expect(text).toContain("-$920.00");
    expect(text).toContain("Refund of $2,760.00 to payment PAY-000001");
    expect(text).toContain("pro-rata with no penalty");
  });

  it("a short-rate cancellation notice says the insured asked and shows the 90% returns", async () => {
    const mailer = fakeMailer();
    const { policyId, stripe } = await glThenCyber(mailer);
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", basis: "short_rate", reason: "Insured sold the business", expectedNetCents: -248400, expectedRefundCents: 0 }, brokerId, { stripe, mailer });
    const text = await textOf((await getPolicyWorkspace(policyId))!.documents[2].id);

    expect(text).toContain("short-rate rule applies");
    expect(text).toContain("(184 unused days), short-rate 90%");
    expect(text).toContain("-$1,656.00");
    expect(text).toContain("-$828.00");
    expect(text).not.toContain("pro-rata with no penalty");
  });

  it("with email off (the seed and the scenario policy) the document is stored and nothing is queued or sent", async () => {
    const mailer = fakeMailer();
    const { policyId } = await issuePolicy({ ...newco, includeCyber: false, expectedNetCents: 365000 }, brokerId, { stripe: fakeStripe(), mailer, email: false });
    await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Scenario", expectedNetCents: 153000 }, brokerId, { mailer, email: false });

    expect((await getPolicyWorkspace(policyId))!.documents.map((d) => [d.displayId, d.kind, d.email])).toEqual([
      ["DOC-000001", "declarations", null],
      ["DOC-000002", "endorsement", null],
    ]);
    expect(mailer.sent).toHaveLength(0);
  });
});

describe("statement PDF (on request, as of now)", () => {
  it("every line in the policyholder's words with its formula and running balance, the replaced charge marked, and what is due", async () => {
    const stripe = fakeStripe();
    const { policyId } = await issuePolicy({ ...newco, includeCyber: false, expectedNetCents: 365000 }, brokerId, { stripe, mailer: fakeMailer() });
    await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId, { email: false });
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Signed application says Feb 22", expectedNetCents: 3500 }, brokerId, { email: false });
    const owner = { role: "policyholder" as const, customerId: (await getPolicyWorkspace(policyId))!.customer.id };

    const statement = (await statementForViewer(policyId, owner, new Date("2026-12-18T04:30:00Z")))!;

    expect(statement.fileName).toBe("CVL-2027-000001-statement-2026-12-18.pdf");
    const text = await pdfText(statement.pdf);
    for (const expected of [
      "Statement",
      "statement as of Dec 18, 2026, 04:30 UTC",
      "Newco Robotics Inc.",
      "General Liability premium",
      "$3,650.00 × 365 ÷ 365 = $3,650.00",
      "Replaced by a change below",
      "Earlier Cyber Liability charge taken back",
      "-($1,825.00 × 306 ÷ 365) = -$1,530.00",
      "$1,825.00 × 313 ÷ 365 = $1,565.00",
      "$5,215.00", // the running balance after the last line
      "Amount due $5,215.00",
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain("L-0000"); // no internal line IDs on the policyholder's document
    expect(await statementForViewer(policyId, broker)).not.toBeNull();
    expect(await statementForViewer(policyId, { role: "policyholder", customerId: "00000000-0000-4000-8000-000000000000" })).toBeNull();
    expect(await statementForViewer("not-a-uuid", broker)).toBeNull();
  });
});
