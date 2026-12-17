import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { NotFoundError, PolicyNotActiveError } from "@/domain/errors";
import type { IsoDate } from "@/domain/types";
import { renderCertificate } from "@/pdf/Certificate";
import type { Role } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { certificates, policies, users, type CertificateCoverage } from "@/server/db/schema";
import { getPolicyWorkspace, type PolicyWorkspace } from "./policyService";

export type CertificateInput = { holderName: string; holderAddress: string | null; description: string | null; additionalInsured: boolean };
type Viewer = { role: Role; customerId: string | null };

const isUuid = (id: string) => z.uuid().safeParse(id).success;
const canSee = (customerId: string, viewer: Viewer) => viewer.role === "broker" || viewer.customerId === customerId;

/** The coverage a certificate shows: every coverage row in force at some point, as it stands now (a replaced row is not). */
const coverageOf = (ws: PolicyWorkspace): CertificateCoverage[] =>
  ws.coverages
    .filter((c) => !c.supersededBy && c.effectiveDate < c.endDate) // one cancelled before it started never covered anything
    .map(({ code, name, limitLabel, effectiveDate, endDate }) => ({ code, name, limitLabel, effectiveDate, endDate }));

const sameCoverage = (a: CertificateCoverage[], b: CertificateCoverage[]) =>
  a.length === b.length && a.every((c, i) => c.code === b[i].code && c.limitLabel === b[i].limitLabel && c.effectiveDate === b[i].effectiveDate && c.endDate === b[i].endDate);

/**
 * A certificate for the broker or the policyholder who owns the policy, rendered once and stored. Only an active policy
 * gets one. The PDF carries a link the certificate holder can open later to see whether the policy still matches it.
 */
export async function issueCertificate(policyId: string, input: CertificateInput, issuer: Viewer & { userId: string }, deps: { appUrl: string }) {
  const ws = await getPolicyWorkspace(policyId);
  if (!ws || !canSee(ws.customer.id, issuer)) throw new NotFoundError();
  if (ws.policy.status !== "active") throw new PolicyNotActiveError("This policy is cancelled, so it can't have a new certificate.");

  // The PDF shows its own number and link, so both are taken before the insert (after validation: numbers never roll back).
  const id = crypto.randomUUID();
  const { rows } = await db.execute<{ display_id: string }>(sql`select 'COI-' || lpad(nextval('certificate_seq')::text, 6, '0') as display_id`);
  const displayId = rows[0].display_id;
  const coverage = coverageOf(ws);
  const issuedAt = new Date();
  const pdf = await renderCertificate({
    head: { policyNumber: ws.policy.policyNumber, certificateDisplayId: displayId, recordedAt: issuedAt, insured: ws.customer },
    holder: { name: input.holderName, address: input.holderAddress },
    description: input.description,
    additionalInsured: input.additionalInsured,
    coverage,
    verifyUrl: `${deps.appUrl}/verify/${id}`,
  });
  await db.insert(certificates).values({
    id,
    displayId,
    policyId,
    issuedByUserId: issuer.userId,
    ...input,
    coverage,
    fileName: `${ws.policy.policyNumber}-${displayId}.pdf`,
    pdf,
    createdAt: issuedAt,
  });
  return { certificateId: id, displayId };
}

/** The policy's certificates, newest first, without their PDFs. */
export async function listCertificates(policyId: string) {
  if (!isUuid(policyId)) return [];
  return db
    .select({
      id: certificates.id,
      displayId: certificates.displayId,
      holderName: certificates.holderName,
      additionalInsured: certificates.additionalInsured,
      issuedByName: users.name,
      createdAt: certificates.createdAt,
    })
    .from(certificates)
    .innerJoin(users, eq(users.id, certificates.issuedByUserId))
    .where(eq(certificates.policyId, policyId))
    .orderBy(desc(certificates.createdAt));
}

/** The stored PDF, for the broker or the policyholder whose customer owns the policy; anyone else gets null. */
export async function getCertificateForViewer(certificateId: string, viewer: Viewer) {
  if (!isUuid(certificateId)) return null;
  const [row] = await db
    .select({ fileName: certificates.fileName, pdf: certificates.pdf, customerId: policies.customerId })
    .from(certificates)
    .innerJoin(policies, eq(policies.id, certificates.policyId))
    .where(eq(certificates.id, certificateId));
  return row && canSee(row.customerId, viewer) ? row : null;
}

/**
 * What the verification link shows anyone who has it: the certificate as issued and the policy as it is now.
 * `as_issued` until the coverage changes; `cancelled` (with its date) and `expired` (from the term end) win.
 */
export async function verifyCertificate(certificateId: string, today: IsoDate) {
  if (!isUuid(certificateId)) return null;
  const [certificate] = await db.select().from(certificates).where(eq(certificates.id, certificateId));
  if (!certificate) return null;
  const ws = (await getPolicyWorkspace(certificate.policyId))!;
  const current = coverageOf(ws);
  const status: "as_issued" | "changed" | "cancelled" | "expired" =
    ws.policy.status === "cancelled" ? "cancelled" : today >= ws.policy.termEnd ? "expired" : sameCoverage(certificate.coverage, current) ? "as_issued" : "changed";
  return {
    displayId: certificate.displayId,
    issuedAt: certificate.createdAt,
    policyNumber: ws.policy.policyNumber,
    insuredName: ws.customer.legalName,
    holderName: certificate.holderName,
    additionalInsured: certificate.additionalInsured,
    status,
    cancelEffectiveDate: ws.policy.cancelEffectiveDate,
    termEnd: ws.policy.termEnd,
    issued: certificate.coverage,
    current,
  };
}
