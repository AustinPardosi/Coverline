// Service seam: real Postgres, fake Stripe, fake Mailtrap sandbox. Subjects and statuses from SPEC "Mailtrap Email Sandbox".
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { getDocumentForViewer } from "@/server/services/documentService";
import { checkEmails, resendEmail } from "@/server/services/emailService";
import { listIntegrationEvents } from "@/server/services/eventService";
import { getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { fakeMailer } from "@/server/test/fakeMailer";
import { fakeStripe } from "@/server/test/fakeStripe";

const SUBJECT = "Your policy CVL-2027-000001 is active [CVL-2027-000001-T1]";
const newco = { customer: { legalName: "Newco Robotics Inc.", email: "founder@newco.test", city: "Oakland", state: "CA" }, termStartDate: "2027-01-01", includeCyber: true, expectedNetCents: 547500 };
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
