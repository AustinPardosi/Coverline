import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import { documents, emailMessages, policies } from "@/server/db/schema";
import type { Role } from "@/server/auth/session";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Store a transaction's rendered PDF and queue its email, inside that transaction. The email is sent after
 * commit (`sendQueuedEmail`); downloads and resends use these stored bytes. No email: the document only.
 */
export async function storeDocument(
  tx: Tx,
  doc: { policyId: string; transactionId: string; kind: (typeof documents.$inferInsert)["kind"]; fileName: string; pdf: Buffer },
  email: { toEmail: string; subject: string } | null,
) {
  const [row] = await tx.insert(documents).values(doc).returning({ id: documents.id });
  if (!email) return { documentId: row.id, emailId: null };
  const [queued] = await tx.insert(emailMessages).values({ policyId: doc.policyId, documentId: row.id, ...email }).returning({ id: emailMessages.id });
  return { documentId: row.id, emailId: queued.id };
}

/** The stored PDF, for the broker or the policyholder whose customer owns the policy; anyone else gets null. */
export async function getDocumentForViewer(documentId: string, viewer: { role: Role; customerId: string | null }) {
  if (!z.uuid().safeParse(documentId).success) return null;
  const [row] = await db
    .select({ document: documents, customerId: policies.customerId })
    .from(documents)
    .innerJoin(policies, eq(policies.id, documents.policyId))
    .where(eq(documents.id, documentId));
  if (!row || (viewer.role !== "broker" && row.customerId !== viewer.customerId)) return null;
  return row.document;
}
