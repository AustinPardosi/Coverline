import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { EmailNotFailedError, MailtrapUnavailableError, NotFoundError } from "@/domain/errors";
import { db } from "@/server/db/client";
import { customers, documents, emailMessages, policies } from "@/server/db/schema";
import { fromAddress, getMailer, type Mailer, type OutgoingMail } from "@/server/integrations/mailtrap";
import { logOutbound } from "./eventService";

const ATTACHED: Record<(typeof documents.$inferSelect)["kind"], string> = {
  declarations: "Your declarations page",
  endorsement: "Your endorsement",
  cancellation_notice: "Your cancellation notice",
};

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** How a policy action emails its document. `email: false` stores the document and sends nothing (seed, scenario policy). */
export type EmailDeps = { mailer?: Mailer | null; email?: false };

/** After commit: send the email the transaction queued, if it queued one. The mailer defaults to the configured sandbox. */
export async function sendQueuedEmail(emailId: string | null, deps: EmailDeps) {
  if (!emailId) return;
  try {
    await sendEmail(emailId, { mailer: deps.mailer === undefined ? getMailer() : deps.mailer });
  } catch (error) {
    // After commit the transaction is saved whatever happens here. An unexpected error must not reach the
    // broker as "nothing was saved": the email is marked failed, so Resend can send it.
    console.error(`Email ${emailId} after commit:`, error);
    await db
      .update(emailMessages)
      .set({ status: "failed", error: error instanceof Error ? error.message : String(error), updatedAt: sql`now()` })
      .where(and(eq(emailMessages.id, emailId), eq(emailMessages.status, "queued")))
      .catch((markError) => console.error(`Email ${emailId} could not be marked failed:`, markError));
  }
}

/**
 * Send a queued email through the Mailtrap sandbox, after the transaction that queued it has committed.
 * Never retries: a refused or unconfigured send leaves the row `failed` for the broker's Resend.
 */
export async function sendEmail(emailId: string, deps: { mailer: Mailer | null }) {
  const [row] = await db
    .select({ email: emailMessages, doc: documents, legalName: customers.legalName })
    .from(emailMessages)
    .innerJoin(documents, eq(documents.id, emailMessages.documentId))
    .innerJoin(policies, eq(policies.id, emailMessages.policyId))
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .where(eq(emailMessages.id, emailId));
  if (!row) throw new NotFoundError("Email");
  const { email, doc, legalName } = row;
  const mark = (set: Partial<typeof emailMessages.$inferInsert>) => db.update(emailMessages).set({ ...set, updatedAt: sql`now()` }).where(eq(emailMessages.id, emailId));

  if (!deps.mailer) {
    await mark({ status: "failed", error: "Mailtrap not configured" });
    return "failed" as const;
  }

  const lines = [
    `Hello ${legalName},`,
    `${email.subject.replace(/ \[[^\]]+\]$/, "")}. ${ATTACHED[doc.kind]} (${doc.displayId}) is attached as a PDF.`,
    "Sign in to Coverline to see your coverage, your statement and what you owe.",
    "This message comes from Coverline's test sandbox. It is not real insurance.",
  ];
  const mail: OutgoingMail = {
    from: fromAddress(),
    to: [{ email: email.toEmail, name: legalName }],
    subject: email.subject,
    text: lines.join("\n\n"),
    html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n"),
    attachments: [{ filename: doc.fileName, content: doc.pdf, type: "application/pdf", disposition: "attachment" }],
  };
  const type = `POST /api/send/${deps.mailer.sandboxId}`;
  const request = { to: email.toEmail, subject: email.subject, attachment: { filename: doc.fileName, bytes: doc.pdf.length } }; // the log keeps the call, not the PDF

  try {
    const { message_ids } = await deps.mailer.send(mail);
    await mark({ status: "sent", mailtrapMessageId: message_ids[0], error: null });
    await logOutbound({ provider: "mailtrap", type, externalId: message_ids[0], payload: { request, response: { message_ids } }, emailId });
    return "sent" as const;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await mark({ status: "failed", error: message });
    await logOutbound({ provider: "mailtrap", type, externalId: `${doc.displayId}:send:${emailId}`, payload: { request }, error: message, emailId });
    return "failed" as const;
  }
}

/** Broker: "Resend" on a failed email. The same row and the stored PDF, sent again once; a second click is refused. */
export async function resendEmail(emailId: string, deps: { mailer: Mailer | null }) {
  const [email] = await db.select({ policyId: emailMessages.policyId }).from(emailMessages).where(eq(emailMessages.id, emailId));
  if (!email) throw new NotFoundError("Email");
  const claimed = await db
    .update(emailMessages)
    .set({ status: "queued", updatedAt: sql`now()` })
    .where(and(eq(emailMessages.id, emailId), eq(emailMessages.status, "failed")))
    .returning({ id: emailMessages.id });
  if (claimed.length === 0) throw new EmailNotFailedError();
  return { policyId: email.policyId, status: await sendEmail(emailId, deps) };
}

/**
 * Broker: "Check emails". Mailtrap has no sandbox webhooks, so read the sandbox once per transaction ID and mark
 * each `sent` email whose subject ends with that ID and whose recipient matches as `captured`. A message the free
 * sandbox has already pushed out (it keeps the newest 10) is not found, and its email stays `sent`.
 */
export async function checkEmails(policyId: string, deps: { mailer: Mailer | null }) {
  const waiting = await db
    .select({ id: emailMessages.id, subject: emailMessages.subject, toEmail: emailMessages.toEmail })
    .from(emailMessages)
    .where(and(eq(emailMessages.policyId, policyId), eq(emailMessages.status, "sent")));
  if (waiting.length === 0) return { captured: 0, notFound: 0 };
  if (!deps.mailer) throw new MailtrapUnavailableError("Mailtrap is not configured, so the sandbox cannot be read.");

  const byTransaction = Map.groupBy(waiting, (e) => /\[([^\]]+)\]$/.exec(e.subject)?.[1] ?? "");
  byTransaction.delete(""); // every subject ends with its transaction ID; one that does not cannot be matched
  const type = `GET /api/sandboxes/${deps.mailer.sandboxId}/messages`;
  let captured = 0;
  for (const [search, emails] of byTransaction) {
    const externalId = `${search}:read:${randomUUID()}`;
    let messages;
    try {
      messages = await deps.mailer.searchMessages(search);
    } catch (error) {
      await logOutbound({ provider: "mailtrap", type, externalId, payload: { search }, error: error instanceof Error ? error.message : String(error), emailId: emails[0].id });
      throw new MailtrapUnavailableError("Mailtrap did not answer, so nothing more was checked. Try again in a moment.");
    }
    const found = emails.filter((e) => messages.some((m) => m.subject.endsWith(`[${search}]`) && m.to_email.toLowerCase() === e.toEmail));
    for (const e of found) {
      await db.update(emailMessages).set({ status: "captured", updatedAt: sql`now()` }).where(and(eq(emailMessages.id, e.id), eq(emailMessages.status, "sent")));
    }
    captured += found.length;
    await logOutbound({ provider: "mailtrap", type, externalId, payload: { search, captured: found.length, messages }, emailId: emails[0].id });
  }
  return { captured, notFound: waiting.length - captured };
}
