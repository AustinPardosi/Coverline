// An in-memory Mailtrap sandbox for service tests: what was sent, and what the sandbox holds for read-back.
import type { Mailer, OutgoingMail, SandboxMessage } from "@/server/integrations/mailtrap";

export function fakeMailer() {
  const sent: OutgoingMail[] = [];
  const sandbox: SandboxMessage[] = []; // a test can empty it: the free sandbox keeps only the newest 10
  const searches: string[] = [];
  let rejection: string | null = null;

  const fake = {
    sandboxId: "5101991",
    sent,
    sandbox,
    searches,
    /** The next send is refused, as Mailtrap does past 1 email per 10 seconds. */
    rejectNext(message: string) {
      rejection = message;
    },
    async send(mail: OutgoingMail) {
      if (rejection) {
        const message = rejection;
        rejection = null;
        throw new Error(message);
      }
      sent.push(mail);
      sandbox.push({ id: 5874700000 + sent.length, subject: mail.subject, to_email: mail.to[0].email, sent_at: new Date().toISOString() });
      return { message_ids: [`mt_${sent.length}`] };
    },
    async searchMessages(search: string) {
      searches.push(search);
      return sandbox.filter((m) => m.subject.includes(search));
    },
  } satisfies Mailer & Record<string, unknown>;
  return fake;
}
