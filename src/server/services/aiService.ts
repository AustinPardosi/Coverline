// The AI helpers. A model reads text and drafts; it never posts and never calculates. Every call is logged in ai_suggestions.
// Email to action: the page opens the normal dialog pre-filled, the engine previews and the broker confirms.
// Explain my bill: plain sentences from the statement, kept only if every dollar amount in them is on the statement.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { AiUnavailableError, NotFoundError, PolicyNotActiveError } from "@/domain/errors";
import { GL_LIMITS, RATING, type GlLimit } from "@/domain/rating";
import { formatDate, formatMoney } from "@/lib/format";
import { db } from "@/server/db/client";
import { getOpenChangeRequest, resolveChangeRequest } from "./changeRequestService";
import { logOutbound } from "./eventService";
import { aiSuggestions, policyTransactions } from "@/server/db/schema";
import { getAi, type AiClient } from "@/server/integrations/openrouter";
import { getPolicyWorkspace, type PolicyWorkspace } from "./policyService";
import { traceStatement } from "./traceService";

const ACTIONS = ["add_coverage", "correct_effective_date", "change_limit", "remove_coverage", "cancel_policy", "none"] as const;
const LIMITS = Object.keys(GL_LIMITS) as [GlLimit, ...GlLimit[]];

// Strict mode: every property required, no others; nullable fields use a type array.
const SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ACTIONS },
    coverage: { type: ["string", "null"], enum: ["GL", "CYBER", null] },
    limit: { type: ["string", "null"], enum: [...LIMITS, null], description: "new General Liability limits, per occurrence/aggregate" },
    effectiveDate: { type: ["string", "null"], description: "YYYY-MM-DD" },
    reason: { type: "string", description: "short reason for the policy timeline" },
    evidenceQuote: { type: "string", description: "exact words copied from the note" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
  },
  required: ["action", "coverage", "limit", "effectiveDate", "reason", "evidenceQuote", "confidence"],
  additionalProperties: false,
};

const Reply = z.object({
  action: z.enum(ACTIONS),
  coverage: z.enum(["GL", "CYBER"]).nullable(),
  limit: z.enum(LIMITS).nullable().default(null), // replies stored before limit changes have none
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
  "- change_limit: General Liability's limits should change from a date; limit is the new limits (1M/2M = $1M per occurrence, $2M aggregate; 2M/4M = $2M per occurrence, $4M aggregate).",
  "- remove_coverage: the customer wants to drop a coverage but keep the policy, from a date (only CYBER can be removed).",
  "- cancel_policy: the customer wants to cancel the whole policy from a date.",
  "- none: the note asks for none of these, or you cannot tell.",
  "effectiveDate is YYYY-MM-DD inside the policy term; give a date without a year the year that puts it inside the term.",
  "evidenceQuote: the words from the note you relied on, copied exactly.",
  "reason: why, in one short sentence for the policy timeline, which the customer also reads; written as a record about the customer in the third person, starting with \"Customer\", never addressed to anyone; no coverage codes and no YYYY-MM-DD dates.",
  "confidence: high only when the note plainly states the action and the date.",
].join("\n");

export type Suggestion = {
  id: string;
  action: Exclude<Reply["action"], "none">;
  coverage: Reply["coverage"];
  limit: Reply["limit"];
  effectiveDate: string;
  reason: string;
  evidenceQuote: string;
  confidence: Reply["confidence"];
};

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

type LoggedCall = { policyId: string; userId: string; kind: "email_to_action" | "explain_bill"; inputText: string; output: unknown; model: string; startedAt: number; changeRequestId?: string };

/**
 * One ai_suggestions row per model call, whatever came of it (the input and the reply), and one outbound
 * row in the integration log, like every Stripe and Mailtrap call: error when no usable reply came back.
 */
async function logCall(call: LoggedCall, status: "failed" | "rejected" | "suggested") {
  const { startedAt, ...values } = call;
  const latencyMs = Date.now() - startedAt;
  const [row] = await db.insert(aiSuggestions).values({ ...values, latencyMs, status }).returning({ id: aiSuggestions.id });
  const cause = (call.output as { error?: unknown } | null)?.error;
  await logOutbound({
    provider: "openrouter",
    type: "POST /api/v1/chat/completions",
    externalId: `ai:${row.id}`,
    payload: { kind: call.kind, model: call.model, status, latencyMs },
    error: status === "failed" ? (typeof cause === "string" ? cause : "The reply did not match the schema") : undefined,
  });
  return row.id;
}

/** Ask for JSON; a failed call comes back as `{ error }` so it is logged like any other answer. */
async function ask(ai: AiClient, request: Parameters<AiClient["completeJson"]>[0]) {
  try {
    return { failed: false, output: await ai.completeJson(request) };
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error; // e.g. "The operation was aborted due to timeout"
    return { failed: true, output: { error: cause instanceof Error ? cause.message : String(cause) } as unknown };
  }
}

/** Why Coverline will not pre-fill this reply: "" when the model could not tell, a reason when a check failed, undefined when it is usable. */
function refusal(r: Reply, note: string, ws: PolicyWorkspace): string | undefined {
  if (r.action === "none" || r.confidence === "low") return "";
  if (!squash(r.evidenceQuote) || !squash(note).includes(squash(r.evidenceQuote))) return "the quoted words are not in the note";
  if (!r.effectiveDate) return "the note gives no date";
  const { termStart, termEnd } = ws.policy;
  if (r.effectiveDate < termStart || r.effectiveDate >= termEnd) return `${formatDate(r.effectiveDate)} is outside the term`;
  const live = ws.coverages.filter((c) => !c.supersededBy);
  if (r.action === "correct_effective_date" && r.coverage !== "CYBER") return "only Cyber's effective date can be corrected";
  if (r.action === "remove_coverage" && r.coverage !== "CYBER") return "only Cyber can be removed; to end General Liability, cancel the policy";
  if (r.action === "correct_effective_date" || r.action === "remove_coverage") {
    const cyberEnd = live.filter((c) => c.code === "CYBER").map((c) => c.endDate).sort().at(-1);
    if (!cyberEnd) return "Cyber Liability is not on the policy";
    if (r.effectiveDate >= cyberEnd) return `Cyber Liability already ends on ${formatDate(cyberEnd)}`;
  }
  if (r.action === "change_limit") {
    if (r.coverage !== "GL") return "only General Liability's limits can change";
    if (!r.limit) return "the note gives no new limits";
    const date = r.effectiveDate;
    const inForce = live.find((c) => c.code === "GL" && c.effectiveDate <= date && date < c.endDate);
    if (inForce?.limitLabel === GL_LIMITS[r.limit].limitLabel) return `General Liability already has ${inForce.limitLabel} on ${formatDate(date)}`;
  }
  if (r.action === "add_coverage") {
    if (!r.coverage) return "the note names no coverage";
    if (live.some((c) => c.code === r.coverage)) return `${RATING[r.coverage].name} is already on the policy`;
  }
  return undefined;
}

const view = (id: string, r: Reply): Suggestion => ({
  id,
  action: r.action as Suggestion["action"],
  coverage: r.coverage,
  limit: r.limit,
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
  changeRequestId?: string, // the policyholder's request the note came from: confirming the suggestion closes it
): Promise<{ status: "suggested"; suggestion: Suggestion } | { status: "unclear"; message: string }> {
  const ai = deps.ai === undefined ? getAi() : deps.ai;
  if (!ai) throw new AiUnavailableError();
  const ws = await getPolicyWorkspace(policyId);
  if (!ws) throw new NotFoundError("Policy");
  if (ws.policy.status !== "active") throw new PolicyNotActiveError("This policy is cancelled, so there is nothing to change.");

  const coverages = ws.coverages
    .filter((c) => !c.supersededBy)
    .map((c) => `${c.code} (${c.name}, ${c.limitLabel}) from ${c.effectiveDate} to ${c.endDate}`)
    .join("; ");
  const today = new Date().toISOString().slice(0, 10);
  const user = `Policy term: ${ws.policy.termStart} to ${ws.policy.termEnd} (the end date is not covered). Today: ${today}.\nCoverages on the policy: ${coverages}.\n\nNote:\n${note}`;

  const startedAt = Date.now();
  const { failed, output } = await ask(ai, { name: "email_to_action", schema: SCHEMA, system: SYSTEM, user });
  const request = changeRequestId ? await getOpenChangeRequest(changeRequestId, policyId) : null;
  const log = (status: "failed" | "rejected" | "suggested") =>
    logCall({ policyId, userId: actorUserId, kind: "email_to_action", inputText: note, output, model: ai.model, startedAt, changeRequestId: request?.id }, status);

  const reply = Reply.safeParse(output);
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
    .select({ id: policyTransactions.id, actorUserId: policyTransactions.actorUserId })
    .from(policyTransactions)
    .where(and(eq(policyTransactions.displayId, transactionDisplayId), eq(policyTransactions.policyId, policyId)));
  if (!t) return;
  const edited = suggestion.effectiveDate !== confirmed.effectiveDate || suggestion.reason !== confirmed.reason;
  const [linked] = await db
    .update(aiSuggestions)
    .set({ transactionId: t.id, status: edited ? "edited" : "accepted" })
    .where(and(eq(aiSuggestions.id, id), eq(aiSuggestions.status, "suggested"))) // a double submit links once
    .returning({ changeRequestId: aiSuggestions.changeRequestId });
  if (linked?.changeRequestId) await resolveChangeRequest(linked.changeRequestId, policyId, { outcome: "done", note: "", transactionId: t.id }, t.actorUserId);
}

const BILL_SCHEMA = {
  type: "object",
  properties: { sentences: { type: "array", items: { type: "string" }, description: "3 to 5 short plain sentences" } },
  required: ["sentences"],
  additionalProperties: false,
};
const Bill = z.object({ sentences: z.array(z.string().trim().min(1)).min(3).max(5) });

const BILL_SYSTEM = [
  "You explain an insurance policy's bill to the policyholder in 3 to 5 short, plain sentences.",
  "Use only the statement lines you are given, in order, and say why the balance is what it is.",
  "Only mention dollar amounts exactly as they appear in the input; never add, subtract or compute new amounts.",
  "No codes, no jargon, no line numbers.",
].join("\n");

/** Every dollar amount written in a text, in cents: "$1,565.00", "−$35.00" and "$35" all count. */
function dollarAmounts(text: string): number[] {
  return [...text.matchAll(/\$\s?(\d[\d,]*)(?:\.(\d{1,2}))?/g)].map(([, dollars, cents = "0"]) => Number(dollars.replace(/,/g, "")) * 100 + Number(cents.padEnd(2, "0")));
}

/** The explanation Coverline writes itself, from the ledger, when the model's cannot be used. */
function templateExplanation(ws: PolicyWorkspace): string[] {
  const total = (types: string[]) => ws.statement.filter((l) => types.includes(l.type)).reduce((sum, l) => sum + l.amountCents, 0);
  const paid = -total(["payment"]);
  const refunded = total(["refund", "refund_reversal"]);
  const disputed = total(["dispute", "dispute_reversal"]);
  const balance = ws.balanceCents;
  return [
    `Your premium for this policy is ${formatMoney(ws.premiumCents)}, the sum of every charge and adjustment on your statement.`,
    paid > 0 ? `You have paid ${formatMoney(paid)}.` : "You have not paid anything yet.",
    ...(disputed > 0 ? [`Your bank took back ${formatMoney(disputed)} of that after a dispute.`] : []),
    ...(refunded > 0 ? [`${formatMoney(refunded)} has been refunded to you.`] : []),
    balance > 0 ? `That leaves ${formatMoney(balance)} to pay.` : balance < 0 ? `That leaves a credit of ${formatMoney(-balance)} on your policy.` : "That leaves nothing to pay.",
    "Open “Why this amount?” on any line to see how it was calculated.",
  ];
}

/** Explain my bill: the model's sentences if every dollar amount in them is on the statement, else the template. */
export async function explainBill(
  policyId: string,
  customerId: string,
  userId: string,
  deps: { ai?: AiClient | null } = {},
): Promise<{ source: "ai" | "template"; sentences: string[] }> {
  const ws = await getPolicyWorkspace(policyId);
  if (!ws || ws.customer.id !== customerId) throw new NotFoundError("Policy");
  const template = { source: "template" as const, sentences: templateExplanation(ws) };
  const ai = deps.ai === undefined ? getAi() : deps.ai;
  if (!ai) return template;

  // Only the statement lines and their calc, in the policyholder's words: no names, IDs or type names.
  const titles = traceStatement(ws, "policyholder");
  const input = {
    balance: formatMoney(ws.balanceCents),
    lines: ws.statement.map((l, i) => {
      const c = l.calc;
      return {
        date: l.effectiveDate,
        what: titles[i].title,
        amount: formatMoney(l.amountCents, { signed: true }),
        balanceAfter: formatMoney(l.balanceCents),
        ...(c && {
          calc: {
            annualPremium: formatMoney(c.annualPremiumCents),
            coveredDays: c.coveredDays,
            termDays: c.termDays,
            from: c.from,
            to: c.to,
            ...(c.chargedCents !== undefined && { charged: formatMoney(c.chargedCents) }),
          },
        }),
      };
    }),
  };
  const user = JSON.stringify(input);
  const startedAt = Date.now();
  const { failed, output } = await ask(ai, { name: "explain_bill", schema: BILL_SCHEMA, system: BILL_SYSTEM, user });
  const log = (status: "failed" | "rejected" | "suggested") => logCall({ policyId, userId, kind: "explain_bill", inputText: user, output, model: ai.model, startedAt }, status);

  const reply = Bill.safeParse(output);
  if (failed || !reply.success) {
    await log("failed");
    return template;
  }
  const onStatement = new Set(dollarAmounts(user));
  if (dollarAmounts(reply.data.sentences.join(" ")).some((cents) => !onStatement.has(cents))) {
    await log("rejected");
    return template;
  }
  await log("suggested");
  return { source: "ai", sentences: reply.data.sentences };
}
