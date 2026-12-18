// Service seam: real Postgres. A certificate of insurance is proof of coverage for a third party (a customer, a landlord):
// it moves no money, so it is not a transaction. Its link lets the holder check later whether the policy still matches.
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_PASSWORD } from "@/lib/demo";
import { NotFoundError, PolicyNotActiveError } from "@/domain/errors";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { getCertificateForViewer, issueCertificate, listCertificates, verifyCertificate } from "@/server/services/certificateService";
import { cancelPolicy, correctEffectiveDate, getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { fakeStripe } from "@/server/test/fakeStripe";
import { pdfText } from "@/server/test/pdfText";

const APP_URL = "https://coverline.test";
const newco = { customer: { legalName: "Newco Robotics Inc.", email: "founder@newco.test", city: "Oakland", state: "CA" }, termStartDate: "2027-01-01", annualRevenueCents: DEMO_REVENUE_CENTS, includeCyber: true, expectedNetCents: 547500 };
const bigco = { holderName: "BigCo Inc.", holderAddress: "1 Market St, San Francisco, CA 94105", description: "Master services agreement", additionalInsured: true };

let broker: { userId: string; role: "broker"; customerId: null };
let owner: { userId: string; role: "policyholder"; customerId: string };
let policyId: string;

beforeEach(async () => {
  await truncateAll(db);
  const [row] = await db.insert(users).values({ email: "broker@coverline.test", passwordHash: await hash(DEMO_PASSWORD, 4), role: "broker", name: "Jordan Lee" }).returning();
  broker = { userId: row.id, role: "broker", customerId: null };
  ({ policyId } = await issuePolicy(newco, row.id, { stripe: fakeStripe(), email: false }));
  const [login] = await db.select().from(users).where(eq(users.email, "founder@newco.test"));
  owner = { userId: login.id, role: "policyholder", customerId: login.customerId! };
});

describe("issueCertificate", () => {
  it("the policyholder gets a PDF naming the holder, every live coverage with its limits and dates, the additional insured, and a link to verify it", async () => {
    const { certificateId, displayId } = await issueCertificate(policyId, bigco, owner, { appUrl: APP_URL });

    expect(displayId).toBe("COI-000001");
    const certificate = (await getCertificateForViewer(certificateId, owner))!;
    expect(certificate.fileName).toBe("CVL-2027-000001-COI-000001.pdf");
    const text = pdfText(certificate.pdf);
    for (const expected of [
      "Certificate of insurance",
      "certificate COI-000001 issued",
      "Newco Robotics Inc.",
      "for information only",
      "General Liability",
      "$1M per occurrence, $2M aggregate",
      "Cyber Liability",
      "$1M aggregate",
      "Jan 1, 2027",
      "Jan 1, 2028",
      "BigCo Inc.",
      "1 Market St, San Francisco, CA 94105",
      "Master services agreement",
      "Additional insured on General Liability",
      `${APP_URL}/verify/${certificateId}`,
    ]) {
      expect(text).toContain(expected);
    }
    expect(await listCertificates(policyId)).toEqual([
      expect.objectContaining({ id: certificateId, displayId: "COI-000001", holderName: "BigCo Inc.", additionalInsured: true, issuedByName: "Newco Robotics Inc." }),
    ]);
    expect(await getCertificateForViewer(certificateId, broker)).not.toBeNull();
    expect(await getCertificateForViewer(certificateId, { role: "policyholder", customerId: randomUUID() })).toBeNull();
    expect(await getCertificateForViewer("not-a-uuid", broker)).toBeNull();
  });

  it("the broker can issue one for the customer; anyone else's policy is not found; a cancelled policy gets none", async () => {
    await issueCertificate(policyId, { ...bigco, additionalInsured: false, holderAddress: null, description: null }, broker, { appUrl: APP_URL });
    expect((await listCertificates(policyId))[0]).toMatchObject({ holderName: "BigCo Inc.", additionalInsured: false, issuedByName: "Jordan Lee" });

    await expect(issueCertificate(policyId, bigco, { ...owner, customerId: randomUUID() }, { appUrl: APP_URL })).rejects.toThrow(NotFoundError);
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Closed the business", expectedNetCents: -276000, expectedRefundCents: 0 }, broker.userId, { stripe: fakeStripe(), email: false });
    await expect(issueCertificate(policyId, bigco, owner, { appUrl: APP_URL })).rejects.toThrow(
      new PolicyNotActiveError("This policy is cancelled, so it can't have a new certificate."),
    );
  });
});

describe("verifyCertificate: what the link shows the certificate holder", () => {
  it("matches the policy until its coverage changes; then it shows both, as issued and as it is now", async () => {
    const { certificateId } = await issueCertificate(policyId, bigco, owner, { appUrl: APP_URL });

    const fresh = (await verifyCertificate(certificateId, "2026-12-18"))!;
    expect(fresh).toMatchObject({ displayId: "COI-000001", policyNumber: "CVL-2027-000001", insuredName: "Newco Robotics Inc.", holderName: "BigCo Inc.", additionalInsured: true, status: "as_issued" });
    expect(fresh.current).toEqual(fresh.issued);

    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER")!;
    await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Signed application says Feb 22", expectedNetCents: -26000 }, broker.userId, { email: false });

    const changed = (await verifyCertificate(certificateId, "2026-12-18"))!;
    expect(changed.status).toBe("changed");
    expect(changed.issued.find((c) => c.code === "CYBER")).toMatchObject({ effectiveDate: "2027-01-01", endDate: "2028-01-01" });
    expect(changed.current.find((c) => c.code === "CYBER")).toMatchObject({ effectiveDate: "2027-02-22", endDate: "2028-01-01" });
  });

  it("says cancelled, with the date, once the policy is cancelled; expired from the term end; nothing for an unknown link", async () => {
    const { certificateId } = await issueCertificate(policyId, bigco, owner, { appUrl: APP_URL });
    expect((await verifyCertificate(certificateId, "2028-01-01"))!.status).toBe("expired");

    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Closed the business", expectedNetCents: -276000, expectedRefundCents: 0 }, broker.userId, { stripe: fakeStripe(), email: false });
    expect(await verifyCertificate(certificateId, "2026-12-18")).toMatchObject({ status: "cancelled", cancelEffectiveDate: "2027-07-01" });

    expect(await verifyCertificate(randomUUID(), "2026-12-18")).toBeNull();
    expect(await verifyCertificate("not-a-uuid", "2026-12-18")).toBeNull();
  });
});
