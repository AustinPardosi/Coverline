// Service seam: real Postgres, a fake model. A policyholder asks for a change in words; the broker acts on it
// (Email to action or the dialogs) and closes it, and the policyholder reads the outcome.
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundError } from "@/domain/errors";
import { db } from "@/server/db/client";
import { truncateAll } from "@/server/db/truncate";
import type { AiClient } from "@/server/integrations/openrouter";
import { recordConfirmation, suggestFromNote } from "@/server/services/aiService";
import { listOpenChangeRequests, listPolicyChangeRequests, requestChange, resolveChangeRequest } from "@/server/services/changeRequestService";
import { correctEffectiveDate, getPolicyWorkspace } from "@/server/services/policyService";
import { createScenarioPolicy } from "@/server/services/scenarioService";
import { seedDemoPeople } from "@/server/test/demoPeople";
import { fakeStripe } from "@/server/test/fakeStripe";

const MESSAGE = "Our Cyber cover actually started on Feb 22, see the signed application.";
const REPLY = {
  action: "correct_effective_date",
  coverage: "CYBER",
  limit: null,
  effectiveDate: "2027-02-22",
  reason: "Customer's signed application shows Cyber from Feb 22",
  evidenceQuote: "Cyber cover actually started on Feb 22",
  confidence: "high",
};
const fakeAi = (reply: unknown): AiClient => ({ model: "test/model", completeJson: async () => reply });

let brokerId: string;
let acmeId: string;
let ownerId: string;
let policyId: string;
let stripe: ReturnType<typeof fakeStripe>; // one per test: its test ids repeat across instances
const owner = () => ({ userId: ownerId, customerId: acmeId });

beforeEach(async () => {
  await truncateAll(db);
  ({ brokerId, acmeId, ownerId } = await seedDemoPeople());
  stripe = fakeStripe();
  ({ policyId } = await createScenarioPolicy(brokerId, { stripe })); // GL from Jan 1, Cyber from Mar 1, paid
});

describe("a policyholder asks for a change", () => {
  it("files CR-000001 on their own policy, open, at the top of the broker's queue", async () => {
    expect(await requestChange(policyId, `  ${MESSAGE} `, owner())).toEqual({ displayId: "CR-000001" });

    expect(await listOpenChangeRequests()).toMatchObject([
      { displayId: "CR-000001", policyId, policyNumber: "CVL-2027-000001", customerName: "Acme Robotics Inc.", requestedBy: "Alex Kim", message: MESSAGE },
    ]);
    expect(await listPolicyChangeRequests(policyId)).toMatchObject([{ displayId: "CR-000001", message: MESSAGE, status: "open", brokerNote: null, transactionDisplayId: null, resolvedBy: null }]);
  });

  it("refuses another customer's policy as not found", async () => {
    await expect(requestChange(policyId, MESSAGE, { userId: ownerId, customerId: crypto.randomUUID() })).rejects.toThrow(NotFoundError);
    expect(await listOpenChangeRequests()).toEqual([]);
  });
});

describe("the broker closes it", () => {
  let requestId: string;
  beforeEach(async () => {
    await requestChange(policyId, MESSAGE, owner());
    [{ id: requestId }] = await listOpenChangeRequests();
  });

  it("declines it with a note the policyholder reads; the queue empties, and closing it again changes nothing", async () => {
    await resolveChangeRequest(requestId, policyId, { outcome: "declined", note: "The signed application says Mar 1." }, brokerId);
    await resolveChangeRequest(requestId, policyId, { outcome: "done", note: "" }, brokerId);

    expect(await listOpenChangeRequests()).toEqual([]);
    expect(await listPolicyChangeRequests(policyId)).toMatchObject([{ status: "declined", brokerNote: "The signed application says Mar 1.", resolvedBy: "Jordan Lee" }]);
  });

  it("is closed as done with the transaction when the broker confirms the dialog Email to action filled from it", async () => {
    const result = await suggestFromNote(policyId, MESSAGE, brokerId, { ai: fakeAi(REPLY) }, requestId);
    if (result.status !== "suggested") throw new Error("expected a suggestion");
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    const confirmed = { effectiveDate: "2027-02-22", reason: REPLY.reason };
    const { transactionDisplayId } = await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: REPLY.reason, expectedNetCents: 3500 }, brokerId, { email: false });
    await recordConfirmation(result.suggestion.id, policyId, transactionDisplayId, confirmed);

    expect(await listOpenChangeRequests()).toEqual([]);
    expect(await listPolicyChangeRequests(policyId)).toMatchObject([{ status: "done", transactionDisplayId: "CVL-2027-000001-T3", resolvedBy: "Jordan Lee", brokerNote: null }]);
  });

  it("is not touched by a request id from another policy", async () => {
    const { policyId: other } = await createScenarioPolicy(brokerId, { stripe });
    await resolveChangeRequest(requestId, other, { outcome: "done", note: "" }, brokerId);
    expect(await listOpenChangeRequests()).toHaveLength(1);
  });
});
