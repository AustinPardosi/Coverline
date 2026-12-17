// Change requests: a policyholder asks for a change in words. The broker makes it with the normal dialogs (Email to
// action can read the request), then closes it as done or declined, with a note the policyholder reads.
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { NotFoundError } from "@/domain/errors";
import { isUuid } from "@/lib/utils";
import { db } from "@/server/db/client";
import { changeRequests, customers, policies, policyTransactions, users } from "@/server/db/schema";

/** The policyholder's own policy only: another customer's is not found. */
export async function requestChange(policyId: string, message: string, owner: { userId: string; customerId: string }) {
  const [policy] = isUuid(policyId) ? await db.select({ customerId: policies.customerId }).from(policies).where(eq(policies.id, policyId)) : [];
  if (!policy || policy.customerId !== owner.customerId) throw new NotFoundError("Policy");
  const [row] = await db.insert(changeRequests).values({ policyId, requestedByUserId: owner.userId, message: message.trim() }).returning({ displayId: changeRequests.displayId });
  return row;
}

/** The broker's queue: every open request, oldest first. */
export async function listOpenChangeRequests() {
  return db
    .select({
      id: changeRequests.id,
      displayId: changeRequests.displayId,
      policyId: changeRequests.policyId,
      policyNumber: policies.policyNumber,
      customerName: customers.legalName,
      requestedBy: users.name,
      message: changeRequests.message,
      createdAt: changeRequests.createdAt,
    })
    .from(changeRequests)
    .innerJoin(policies, eq(policies.id, changeRequests.policyId))
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .innerJoin(users, eq(users.id, changeRequests.requestedByUserId))
    .where(eq(changeRequests.status, "open"))
    .orderBy(asc(changeRequests.createdAt));
}

export type PolicyChangeRequest = Awaited<ReturnType<typeof listPolicyChangeRequests>>[number];

/** One policy's requests, newest first, with how each was closed. Callers have already checked who may see the policy. */
export async function listPolicyChangeRequests(policyId: string) {
  const [requester, resolver] = [alias(users, "requester"), alias(users, "resolver")];
  return db
    .select({
      id: changeRequests.id,
      displayId: changeRequests.displayId,
      requestedBy: requester.name,
      message: changeRequests.message,
      status: changeRequests.status,
      brokerNote: changeRequests.brokerNote,
      transactionDisplayId: policyTransactions.displayId,
      resolvedBy: resolver.name,
      createdAt: changeRequests.createdAt,
      resolvedAt: changeRequests.resolvedAt,
    })
    .from(changeRequests)
    .innerJoin(requester, eq(requester.id, changeRequests.requestedByUserId))
    .leftJoin(policyTransactions, eq(policyTransactions.id, changeRequests.transactionId))
    .leftJoin(resolver, eq(resolver.id, changeRequests.resolvedByUserId))
    .where(eq(changeRequests.policyId, policyId))
    .orderBy(desc(changeRequests.createdAt));
}

/** Close an open request on this policy. Closing it again, or naming another policy, changes nothing. */
export async function resolveChangeRequest(
  id: string,
  policyId: string,
  close: { outcome: "done" | "declined"; note: string; transactionId?: string },
  brokerId: string | null,
) {
  if (!isUuid(id)) return;
  await db
    .update(changeRequests)
    .set({ status: close.outcome, brokerNote: close.note.trim() || null, transactionId: close.transactionId, resolvedByUserId: brokerId, resolvedAt: sql`now()` })
    .where(and(eq(changeRequests.id, id), eq(changeRequests.policyId, policyId), eq(changeRequests.status, "open")));
}

/** An open request on this policy, for Email to action to read and link; null otherwise. */
export async function getOpenChangeRequest(id: string, policyId: string) {
  if (!isUuid(id)) return null;
  const [row] = await db
    .select({ id: changeRequests.id, displayId: changeRequests.displayId, message: changeRequests.message })
    .from(changeRequests)
    .where(and(eq(changeRequests.id, id), eq(changeRequests.policyId, policyId), eq(changeRequests.status, "open")));
  return row ?? null;
}
