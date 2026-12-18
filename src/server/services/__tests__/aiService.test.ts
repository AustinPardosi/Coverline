// Service seam: real Postgres, a fake model. Email to action drafts; the engine computes and the broker confirms.
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { AiUnavailableError } from "@/domain/errors";
import { db } from "@/server/db/client";
import { aiSuggestions } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import type { AiClient, JsonRequest } from "@/server/integrations/openrouter";
import { explainBill, getOpenSuggestion, recordConfirmation, suggestFromNote } from "@/server/services/aiService";
import { listIntegrationEvents } from "@/server/services/eventService";
import { correctEffectiveDate, getPolicyWorkspace, previewCorrection, previewLimitChange, previewRemoveCoverage, removeCoverage } from "@/server/services/policyService";
import { createScenarioPolicy } from "@/server/services/scenarioService";
import { seedDemoPeople } from "@/server/test/demoPeople";
import { fakeStripe } from "@/server/test/fakeStripe";

const NOTE = "Acme confirmed Cyber actually started on Feb 22, see signed application";
const GOOD = {
  action: "correct_effective_date",
  coverage: "CYBER",
  limit: null,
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
      suggestion: { id: expect.any(String), action: "correct_effective_date", coverage: "CYBER", limit: null, effectiveDate: "2027-02-22", reason: GOOD.reason, evidenceQuote: GOOD.evidenceQuote, confidence: "high" },
    });
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    expect((await previewCorrection(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22" })).netCents).toBe(3500);

    expect(await logged()).toMatchObject([{ policyId, userId: brokerId, kind: "email_to_action", inputText: NOTE, output: GOOD, model: "test/model", status: "suggested", transactionId: null }]);
    expect((await logged())[0].latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("turns a contract that needs higher limits into a General Liability limit change from Jul 1 that previews at +$920.00", async () => {
    const note = "Our new enterprise customer requires $2M per occurrence starting July 1.";
    const reply = { ...GOOD, action: "change_limit", coverage: "GL", limit: "2M/4M", effectiveDate: "2027-07-01", reason: "New customer contract requires higher limits", evidenceQuote: "requires $2M per occurrence starting July 1" };
    const result = await suggestFromNote(policyId, note, brokerId, { ai: fakeAi(reply) });

    expect(result).toMatchObject({ status: "suggested", suggestion: { action: "change_limit", coverage: "GL", limit: "2M/4M", effectiveDate: "2027-07-01" } });
    expect((await previewLimitChange(policyId, { limit: "2M/4M", effectiveDate: "2027-07-01" })).netCents).toBe(92000);
  });

  it("turns a customer dropping Cyber into a removal from Jul 1 that previews at -$920.00", async () => {
    const note = "We stopped storing customer data, please drop the Cyber cover from July 1.";
    const reply = { ...GOOD, action: "remove_coverage", effectiveDate: "2027-07-01", reason: "Customer no longer stores customer data", evidenceQuote: "drop the Cyber cover from July 1" };
    const result = await suggestFromNote(policyId, note, brokerId, { ai: fakeAi(reply) });

    expect(result).toMatchObject({ status: "suggested", suggestion: { action: "remove_coverage", coverage: "CYBER", limit: null, effectiveDate: "2027-07-01" } });
    expect((await previewRemoveCoverage(policyId, { code: "CYBER", effectiveDate: "2027-07-01" })).netCents).toBe(-92000);
  });

  it("asks with the term, the live coverages and the note, under a strict schema, and tells the model it never calculates", async () => {
    const ai = fakeAi(GOOD);
    await suggestFromNote(policyId, NOTE, brokerId, { ai });

    const [request] = ai.requests;
    expect(request.name).toBe("email_to_action");
    expect(request.schema).toMatchObject({ type: "object", additionalProperties: false, required: ["action", "coverage", "limit", "effectiveDate", "reason", "evidenceQuote", "confidence"] });
    expect(request.system).toContain("You never calculate amounts.");
    expect(request.user).toContain("Policy term: 2027-01-01 to 2028-01-01");
    expect(request.user).toContain("GL (General Liability, $1M per occurrence, $2M aggregate) from 2027-01-01 to 2028-01-01; CYBER (Cyber Liability, $1M aggregate) from 2027-03-01 to 2028-01-01");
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
    ["removing General Liability", { action: "remove_coverage", coverage: "GL" }, "Couldn't tell what to do: only Cyber can be removed; to end General Liability, cancel the policy."],
    ["a limit change that names no limits", { action: "change_limit", coverage: "GL", limit: null }, "Couldn't tell what to do: the note gives no new limits."],
    ["a limit change for Cyber", { action: "change_limit", coverage: "CYBER", limit: "2M/4M" }, "Couldn't tell what to do: only General Liability's limits can change."],
    ["the limits General Liability already has", { action: "change_limit", coverage: "GL", limit: "1M/2M" }, "Couldn't tell what to do: General Liability already has $1M per occurrence, $2M aggregate on Feb 22, 2027."],
  ])("refuses %s, shows why and logs it as rejected", async (_, change, message) => {
    expect(await suggestFromNote(policyId, NOTE, brokerId, { ai: fakeAi({ ...GOOD, ...change }) })).toEqual({ status: "unclear", message });
    expect(await logged()).toMatchObject([{ status: "rejected", output: { ...GOOD, ...change } }]);
  });

  it("refuses to remove or correct Cyber on or after the day it already ends", async () => {
    await removeCoverage(policyId, { code: "CYBER", effectiveDate: "2027-07-01", reason: "Customer dropped Cyber", expectedNetCents: -92000 }, brokerId, { email: false });
    const note = "Please drop the Cyber cover from August 1.";
    const remove = { ...GOOD, action: "remove_coverage", effectiveDate: "2027-08-01", evidenceQuote: "drop the Cyber cover from August 1" };

    expect(await suggestFromNote(policyId, note, brokerId, { ai: fakeAi(remove) })).toEqual({ status: "unclear", message: "Couldn't tell what to do: Cyber Liability already ends on Jul 1, 2027." });
    expect(await suggestFromNote(policyId, note, brokerId, { ai: fakeAi({ ...remove, action: "correct_effective_date" }) })).toEqual({
      status: "unclear",
      message: "Couldn't tell what to do: Cyber Liability already ends on Jul 1, 2027.",
    });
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

  it("every model call is an outbound OpenRouter row in the integration log: processed with an answer, error with the cause", async () => {
    await suggestFromNote(policyId, NOTE, brokerId, { ai: fakeAi(GOOD) });
    const timeout = new AiUnavailableError(new Error("The operation was aborted due to timeout"));
    await expect(suggestFromNote(policyId, NOTE, brokerId, { ai: fakeAi(timeout) })).rejects.toThrow(AiUnavailableError);

    const calls = await logged();
    const id = (status: string) => calls.find((c) => c.status === status)!.id;
    const rows = await listIntegrationEvents({ provider: "openrouter" });
    expect(rows.map((r) => [r.direction, r.type, r.externalId, r.outcome, r.error]).sort()).toEqual(
      [
        ["outbound", "POST /api/v1/chat/completions", `ai:${id("suggested")}`, "processed", null],
        ["outbound", "POST /api/v1/chat/completions", `ai:${id("failed")}`, "error", "The operation was aborted due to timeout"],
      ].sort(),
    );
    expect(rows.find((r) => r.outcome === "processed")!.payload).toMatchObject({ kind: "email_to_action", model: "test/model", status: "suggested" });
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

describe("explainBill (policyholder)", () => {
  let acmeId: string;
  beforeEach(async () => {
    acmeId = (await getPolicyWorkspace(policyId))!.customer.id;
    // SPEC step 5: Cyber corrected to Feb 22, $35.00 due. Premium 521500, paid 518000.
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Start date was Feb 22 per signed application", expectedNetCents: 3500 }, brokerId, {
      email: false,
    });
  });
  const answer = (...sentences: string[]) => fakeAi({ sentences });
  const TEMPLATE = [
    "Your premium for this policy is $5,215.00, the sum of every charge and adjustment on your statement.",
    "You have paid $5,180.00.",
    "That leaves $35.00 to pay.",
    "Open “Why this amount?” on any line to see how it was calculated.",
  ];

  it("returns the model's sentences when every dollar amount is on the statement, and logs it", async () => {
    const ai = answer(
      "Your Cyber Liability start date moved from Mar 1 to Feb 22, 2027.",
      "The earlier Cyber charge of $1,530.00 was taken back and replaced by a charge of $1,565.00 for 313 days.",
      "That difference is why you now owe $35.",
    );
    expect(await explainBill(policyId, acmeId, brokerId, { ai })).toEqual({
      source: "ai",
      sentences: [
        "Your Cyber Liability start date moved from Mar 1 to Feb 22, 2027.",
        "The earlier Cyber charge of $1,530.00 was taken back and replaced by a charge of $1,565.00 for 313 days.",
        "That difference is why you now owe $35.",
      ],
    });
    expect(await logged()).toMatchObject([{ kind: "explain_bill", status: "suggested", policyId, model: "test/model" }]);
  });

  it("sends only the statement lines and their calc: plain titles, amounts, balances, no names or internal IDs", async () => {
    const ai = answer("a.", "b.", "c.");
    await explainBill(policyId, acmeId, brokerId, { ai });
    const { user, system, name } = ai.requests[0];

    expect(name).toBe("explain_bill");
    expect(system).toContain("never add, subtract or compute new amounts");
    const input = JSON.parse(user);
    expect(input.balance).toBe("$35.00");
    expect(input.lines).toHaveLength(6);
    expect(input.lines[5]).toEqual({
      date: "2027-02-22",
      what: "Cyber Liability premium",
      amount: "+$1,565.00",
      balanceAfter: "$35.00",
      calc: { annualPremium: "$1,825.00", coveredDays: 313, termDays: 365, from: "2027-02-22", to: "2028-01-01" },
    });
    expect(user).not.toMatch(/Acme|@|L-\d|PAY-|CVL-|pi_|premium_charge/);
  });

  it("replaces an answer with a dollar amount that is not on the statement by the template, and logs it as rejected", async () => {
    const ai = answer("Your policy costs $5,215.00.", "You paid $5,180.00.", "You owe $40.00.");
    expect(await explainBill(policyId, acmeId, brokerId, { ai })).toEqual({ source: "template", sentences: TEMPLATE });
    expect(await logged()).toMatchObject([{ kind: "explain_bill", status: "rejected" }]);
  });

  it.each([
    ["a failed call", new AiUnavailableError()],
    ["a reply that breaks the schema", { sentences: ["Only one sentence."] }],
  ])("falls back to the template on %s and logs it as failed", async (_, reply) => {
    expect(await explainBill(policyId, acmeId, brokerId, { ai: fakeAi(reply) })).toEqual({ source: "template", sentences: TEMPLATE });
    expect(await logged()).toMatchObject([{ kind: "explain_bill", status: "failed" }]);
  });

  it("the template says what a dispute took back, so the sentences still add up", async () => {
    const disputed = (await createScenarioPolicy(brokerId, { stripe }, "disputed")).policyId;
    expect(await explainBill(disputed, acmeId, brokerId, { ai: null })).toEqual({
      source: "template",
      sentences: [
        "Your premium for this policy is $5,180.00, the sum of every charge and adjustment on your statement.",
        "You have paid $5,180.00.",
        "Your bank took back $1,530.00 of that after a dispute.",
        "That leaves $1,530.00 to pay.",
        "Open “Why this amount?” on any line to see how it was calculated.",
      ],
    });
  });

  it("gives the template without calling anything when no model is configured", async () => {
    expect(await explainBill(policyId, acmeId, brokerId, { ai: null })).toEqual({ source: "template", sentences: TEMPLATE });
    expect(await logged()).toEqual([]);
  });

  it("refuses another customer's policy", async () => {
    await expect(explainBill(policyId, "00000000-0000-4000-8000-000000000000", brokerId, { ai: answer("a.", "b.", "c.") })).rejects.toThrow("Policy not found.");
  });
});
