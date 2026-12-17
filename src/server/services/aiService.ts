// Email to action: a model drafts one policy action from a note the broker pastes. It never posts and never calculates:
// the page opens the normal dialog pre-filled, the engine previews and the broker confirms. Every call is logged in ai_suggestions.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { AiUnavailableError, NotFoundError, PolicyNotActiveError } from "@/domain/errors";
import { RATING_V1 } from "@/domain/rating";
import { formatDate } from "@/lib/format";
import { db } from "@/server/db/client";
import { aiSuggestions, policyTransactions } from "@/server/db/schema";
import { getAi, type AiClient } from "@/server/integrations/openrouter";
import { getPolicyWorkspace, type PolicyWorkspace } from "./policyService";

const ACTIONS = ["add_coverage", "correct_effective_date", "cancel_policy", "none"] as const;

// Strict mode: every property required, no others; nullable fields use a type array.
const SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ACTIONS },
    coverage: { type: ["string", "null"], enum: ["GL", "CYBER", null] },
    effectiveDate: { type: ["string", "null"], description: "YYYY-MM-DD" },
    reason: { type: "string", description: "short reason for the policy timeline" },
    evidenceQuote: { type: "string", description: "exact words copied from the note" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
  },
  required: ["action", "coverage", "effectiveDate", "reason", "evidenceQuote", "confidence"],
  additionalProperties: false,
};

const Reply = z.object({
  action: z.enum(ACTIONS),
  coverage: z.enum(["GL", "CYBER"]).nullable(),
  effectiveDate: z.iso.date().nullable(),
  reason: z.string(),
  evidenceQuote: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
});
type Reply = z.infer<typeof Reply>;

const SYSTEM = [
  "You draft one policy action for an insurance broker from a customer's note. You never calculate amounts.",
  "Actions:",
  "- correct_effective_date: a coverage already on the policy should have started on a different date (only CYBER can be corrected).",
  "- add_coverage: the customer wants a coverage the policy does not have yet, from a date.",
  "- cancel_policy: the customer wants to cancel the whole policy from a date.",
  "- none: the note asks for none of these, or you cannot tell.",
  "effectiveDate is YYYY-MM-DD inside the policy term; give a date without a year the year that puts it inside the term.",
  "evidenceQuote: the words from the note you relied on, copied exactly.",
  "reason: one short sentence in plain words for the policy timeline, which the customer also reads; no coverage codes and no YYYY-MM-DD dates.",
  "confidence: high only when the note plainly states the action and the date.",
].join("\n");

export type Suggestion = {
  id: string;
  action: Exclude<Reply["action"], "none">;
  coverage: Reply["coverage"];
  effectiveDate: string;
  reason: string;
  evidenceQuote: string;
  confidence: Reply["confidence"];
};

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Why Coverline will not pre-fill this reply: "" when the model could not tell, a reason when a check failed, undefined when it is usable. */
function refusal(r: Reply, note: string, ws: PolicyWorkspace): string | undefined {
  if (r.action === "none" || r.confidence === "low") return "";
  if (!squash(r.evidenceQuote) || !squash(note).includes(squash(r.evidenceQuote))) return "the quoted words are not in the note";
  if (!r.effectiveDate) return "the note gives no date";
  const { termStart, termEnd } = ws.policy;
  if (r.effectiveDate < termStart || r.effectiveDate >= termEnd) return `${formatDate(r.effectiveDate)} is outside the term`;
  const live = ws.coverages.filter((c) => !c.supersededBy);
  if (r.action === "correct_effective_date") {
    if (r.coverage !== "CYBER") return "only Cyber's effective date can be corrected";
    if (!live.some((c) => c.code === "CYBER")) return "Cyber Liability is not on the policy";
  }
  if (r.action === "add_coverage") {
    if (!r.coverage) return "the note names no coverage";
    if (live.some((c) => c.code === r.coverage)) return `${RATING_V1[r.coverage].name} is already on the policy`;
  }
  return undefined;
}

const view = (id: string, r: Reply): Suggestion => ({
  id,
  action: r.action as Suggestion["action"],
  coverage: r.coverage,
  effectiveDate: r.effectiveDate!,
  reason: r.reason,
  evidenceQuote: r.evidenceQuote,
  confidence: r.confidence,
});

export async function suggestFromNote(
  policyId: string,
  note: string,
  actorUserId: string,
  deps: { ai?: AiClient | null } = {},
): Promise<{ status: "suggested"; suggestion: Suggestion } | { status: "unclear"; message: string }> {
  const ai = deps.ai === undefined ? getAi() : deps.ai;
  if (!ai) throw new AiUnavailableError();
  const ws = await getPolicyWorkspace(policyId);
  if (!ws) throw new NotFoundError("Policy");
  if (ws.policy.status !== "active") throw new PolicyNotActiveError("This policy is cancelled, so there is nothing to change.");

  const coverages = ws.coverages
    .filter((c) => !c.supersededBy)
    .map((c) => `${c.code} (${c.name}) from ${c.effectiveDate}`)
    .join("; ");
  const today = new Date().toISOString().slice(0, 10);
  const user = `Policy term: ${ws.policy.termStart} to ${ws.policy.termEnd} (the end date is not covered). Today: ${today}.\nCoverages on the policy: ${coverages}.\n\nNote:\n${note}`;

  const started = Date.now();
  let raw: unknown;
  let failed = false;
  try {
    raw = await ai.completeJson({ name: "email_to_action", schema: SCHEMA, system: SYSTEM, user });
  } catch (error) {
    failed = true;
    raw = { error: error instanceof Error ? error.message : String(error) };
  }
  const log = async (status: "failed" | "rejected" | "suggested") => {
    const values = { policyId, userId: actorUserId, kind: "email_to_action", inputText: note, output: raw, model: ai.model, latencyMs: Date.now() - started, status };
    const [row] = await db.insert(aiSuggestions).values(values).returning({ id: aiSuggestions.id });
    return row.id;
  };

  const reply = Reply.safeParse(raw);
  if (failed || !reply.success) {
    await log("failed");
    throw new AiUnavailableError();
  }
  const why = refusal(reply.data, note, ws);
  if (why !== undefined) {
    await log("rejected");
    return { status: "unclear", message: why ? `Couldn't tell what to do: ${why}.` : "Couldn't tell what to do from this note." };
  }
  return { status: "suggested", suggestion: view(await log("suggested"), reply.data) };
}

/** A suggestion still waiting for the broker on this policy, to pre-fill its dialog; null once confirmed or if it is not this policy's. */
export async function getOpenSuggestion(id: string, policyId: string): Promise<Suggestion | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const [row] = await db
    .select()
    .from(aiSuggestions)
    .where(and(eq(aiSuggestions.id, id), eq(aiSuggestions.policyId, policyId), eq(aiSuggestions.kind, "email_to_action"), eq(aiSuggestions.status, "suggested")));
  const reply = row && Reply.safeParse(row.output);
  return reply?.success ? view(row.id, reply.data) : null;
}

/** After the broker confirmed a pre-filled dialog: link the transaction, `accepted` as suggested or `edited` if the date or reason changed. */
export async function recordConfirmation(id: string, policyId: string, transactionDisplayId: string, confirmed: { effectiveDate: string; reason: string }) {
  const suggestion = await getOpenSuggestion(id, policyId);
  if (!suggestion) return;
  const [t] = await db
    .select({ id: policyTransactions.id })
    .from(policyTransactions)
    .where(and(eq(policyTransactions.displayId, transactionDisplayId), eq(policyTransactions.policyId, policyId)));
  if (!t) return;
  const edited = suggestion.effectiveDate !== confirmed.effectiveDate || suggestion.reason !== confirmed.reason;
  await db
    .update(aiSuggestions)
    .set({ transactionId: t.id, status: edited ? "edited" : "accepted" })
    .where(and(eq(aiSuggestions.id, id), eq(aiSuggestions.status, "suggested"))); // a double submit links once
}
