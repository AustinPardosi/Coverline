import { MailtrapClient, type Address, type Attachment } from "mailtrap";
import { z } from "zod";

export type OutgoingMail = { from: Address; to: Address[]; subject: string; text: string; html: string; attachments: Attachment[] };

const SandboxMessage = z.object({ id: z.number(), subject: z.string(), to_email: z.string(), sent_at: z.string() });
export type SandboxMessage = z.infer<typeof SandboxMessage>;

/** The part of Mailtrap a service uses; the real sandbox fits it and a test passes a fake. */
export type Mailer = {
  sandboxId: string;
  send(mail: OutgoingMail): Promise<{ message_ids: string[] }>;
  searchMessages(search: string): Promise<SandboxMessage[]>;
};

/** The Email Sandbox, or null when MAILTRAP_API_TOKEN is unset: then nothing is sent and the email shows "Mailtrap not configured". */
export function getMailer(): Mailer | null {
  const token = process.env.MAILTRAP_API_TOKEN;
  const sandboxId = process.env.MAILTRAP_SANDBOX_ID;
  if (!token || !sandboxId) return null;
  const client = new MailtrapClient({ token, sandbox: true, sandboxId: Number(sandboxId) });
  return {
    sandboxId,
    send: (mail) => client.send(mail),
    // Plain fetch: the SDK's message reader needs an account ID and calls an older path.
    async searchMessages(search) {
      const url = `https://mailtrap.io/api/sandboxes/${sandboxId}/messages?search=${encodeURIComponent(search)}`;
      const response = await fetch(url, { headers: { "Api-Token": token }, signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`Mailtrap answered ${response.status}`);
      return z.array(SandboxMessage).parse(await response.json());
    },
  };
}

export const fromAddress = (): Address => ({ name: "Coverline", email: process.env.MAILTRAP_FROM_EMAIL || "policies@coverline.test" });
