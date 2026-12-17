// Service seam: real Postgres, a fake model. Email to action drafts; the engine computes and the broker confirms.
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { AiUnavailableError } from "@/domain/errors";
import { db } from "@/server/db/client";
import { aiSuggestions } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import type { AiClient, JsonRequest } from "@/server/integrations/openrouter";
import { getOpenSuggestion, recordConfirmation, suggestFromNote } from "@/server/services/aiService";
import { correctEffectiveDate, getPolicyWorkspace, previewCorrection } from "@/server/services/policyService";
import { createScenarioPolicy } from "@/server/services/scenarioService";
import { seedDemoPeople } from "@/server/test/demoPeople";
import { fakeStripe } from "@/server/test/fakeStripe";

const NOTE = "Acme confirmed Cyber actually started on Feb 22, see signed application";
const GOOD = {
  action: "correct_effective_date",
  coverage: "CYBER",
  effectiveDate: "2027-02-22",
  reason: "Start date was Feb 22 per signed application",
  evidenceQuote: "Cyber actually started on Feb 22",
  confidence: "high",
};

/** A model that answers with `reply` (or fails with it) and remembers what it was asked. */
function fakeAi(reply: unknown): AiClient & { requests: JsonRequest[] } {
  const requests: JsonRequest[] = [];
  return {
    model: "test/model",
    requests,
    async completeJson(request) {
      requests.push(request);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

let brokerId: string;
let policyId: string;
let stripe: ReturnType<typeof fakeStripe>;
const logged = () => db.select().from(aiSuggestions);

beforeEach(async () => {
  await truncateAll(db);
  ({ brokerId } = await seedDemoPeople());
  stripe = fakeStripe();
  ({ policyId } = await createScenarioPolicy(brokerId, { stripe })); // GL from Jan 1, Cyber from Mar 1, paid
});

describe("suggestFromNote", () => {
  it("turns the scenario note into a Cyber correction to Feb 22 that previews at +$35.00, and logs it", async () => {
    const ai = fakeAi(GOOD);
    const result = await suggestFromNote(policyId, NOTE, brokerId, { ai });

    expect(result).toEqual({
      status: "suggested",
      suggestion: { id: expect.any(String), action: "correct_effective_date", coverage: "CYBER", effectiveDate: "2027-02-22", reason: GOOD.reason, evidenceQuote: GOOD.evidenceQuote, confidence: "high" },
    });
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    expect((await previewCorrection(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22" })).netCents).toBe(3500);

    expect(await logged()).toMatchObject([{ policyId, userId: brokerId, kind: "email_to_action", inputText: NOTE, output: GOOD, model: "test/model", status: "suggested", transactionId: null }]);
    expect((await logged())[0].latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("asks with the term, the live coverages and the note, under a strict schema, and tells the model it never calculates", async () => {
    const ai = fakeAi(GOOD);
    await suggestFromNote(policyId, NOTE, brokerId, { ai });

    const [request] = ai.requests;
    expect(request.name).toBe("email_to_action");
    expect(request.schema).toMatchObject({ type: "object", additionalProperties: false, required: ["action", "coverage", "effectiveDate", "reason", "evidenceQuote", "confidence"] });
    expect(request.system).toContain("You never calculate amounts.");
    expect(request.user).toContain("Policy term: 2027-01-01 to 2028-01-01");
    expect(request.user).toContain("GL (General Liability) from 2027-01-01; CYBER (Cyber Liability) from 2027-03-01");
    expect(request.user).toContain(`Note:\n${NOTE}`);
  });

  it.each([
    ["action none", { action: "none", coverage: null, effectiveDate: null }, "Couldn't tell what to do from this note."],
    ["low confidence", { confidence: "low" }, "Couldn't tell what to do from this note."],
    ["a quote that is not in the note", { evidenceQuote: "Cyber started on Feb 22" }, "Couldn't tell what to do: the quoted words are not in the note."],
    ["a date outside the term", { effectiveDate: "2028-02-22" }, "Couldn't tell what to do: Feb 22, 2028 is outside the term."],
    ["no date", { effectiveDate: null }, "Couldn't tell what to do: the note gives no date."],
    ["a General Liability correction", { coverage: "GL" }, "Couldn't tell what to do: only Cyber's effective date can be corrected."],
    ["adding a coverage that is already live", { action: "add_coverage" }, "Couldn't tell what to do: Cyber Liability is already on the policy."],
  ])("refuses %s, shows why and logs it as rejected", async (_, change, message) => {
    expect(await suggestFromNote(policyId, NOTE, brokerId, { ai: fakeAi({ ...GOOD, ...change }) })).toEqual({ status: "unclear", message });
    expect(await logged()).toMatchObject([{ status: "rejected", output: { ...GOOD, ...change } }]);
  });

  it.each([
    ["a reply that breaks the schema", { ...GOOD, action: "delete_policy" }],
    ["a failed call", new AiUnavailableError()],
  ])("throws AiUnavailableError on %s and logs it as failed", async (_, reply) => {
    await expect(suggestFromNote(policyId, NOTE, brokerId, { ai: fakeAi(reply) })).rejects.toThrow("AI unavailable, use the form.");
    expect(await logged()).toMatchObject([{ status: "failed", model: "test/model", transactionId: null }]);
  });

  it("is unavailable without a configured model", async () => {
    await expect(suggestFromNote(policyId, NOTE, brokerId, { ai: null })).rejects.toThrow(AiUnavailableError);
  });
});

describe("confirming a suggestion", () => {
  async function suggestThenCorrect(newEffectiveDate: string, expectedNetCents: number) {
    const result = await suggestFromNote(policyId, NOTE, brokerId, { ai: fakeAi(GOOD) });
    if (result.status !== "suggested") throw new Error("expected a suggestion");
    const { suggestion } = result;
    expect(await getOpenSuggestion(suggestion.id, policyId)).toEqual(suggestion);
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    const { transactionDisplayId } = await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate, reason: suggestion.reason, expectedNetCents }, brokerId, { email: false });
    await recordConfirmation(suggestion.id, policyId, transactionDisplayId, { effectiveDate: newEffectiveDate, reason: suggestion.reason });
    return suggestion;
  }

  it("links the transaction, marks it accepted and the timeline shows AI suggested, broker confirmed", async () => {
    const suggestion = await suggestThenCorrect("2027-02-22", 3500);

    const [row] = await logged();
    expect(row.status).toBe("accepted");
    const ws = (await getPolicyWorkspace(policyId))!;
    expect(row.transactionId).toBe(ws.timeline.find((t) => t.displayId === "CVL-2027-000001-T3")!.id);
    expect(ws.timeline.map((t) => [t.displayId, t.aiSuggested])).toEqual([
      ["CVL-2027-000001-T1", false],
      ["CVL-2027-000001-T2", false],
      ["CVL-2027-000001-T3", true],
    ]);
    expect(await getOpenSuggestion(suggestion.id, policyId)).toBeNull(); // used up: the dialog does not open again
  });

  it("marks it edited when the broker changed the date before confirming", async () => {
    await suggestThenCorrect("2027-02-15", 7000); // Cyber Feb 15 to Jan 1: 320 days = 160000, net +7000
    expect((await logged())[0].status).toBe("edited");
  });

  it("never links a suggestion made for another policy", async () => {
    const result = await suggestFromNote(policyId, NOTE, brokerId, { ai: fakeAi(GOOD) });
    if (result.status !== "suggested") throw new Error("expected a suggestion");
    const { policyId: other } = await createScenarioPolicy(brokerId, { stripe });

    expect(await getOpenSuggestion(result.suggestion.id, other)).toBeNull();
    await recordConfirmation(result.suggestion.id, other, "CVL-2027-000002-T1", { effectiveDate: "2027-02-22", reason: GOOD.reason });
    expect(await db.select().from(aiSuggestions).where(eq(aiSuggestions.id, result.suggestion.id))).toMatchObject([{ status: "suggested", transactionId: null }]);
  });
});
