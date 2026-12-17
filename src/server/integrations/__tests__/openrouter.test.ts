// The OpenRouter call at its HTTP boundary: the exact request CLAUDE.md asks for, and every failure shape OpenRouter documents.
import { describe, expect, it } from "vitest";
import { AiUnavailableError } from "@/domain/errors";
import { createOpenRouter, getAi } from "@/server/integrations/openrouter";

const MODEL = "liquid/lfm-3-1.7b:free";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const answer = (content: string | null) => json({ choices: [{ message: { content }, finish_reason: "stop" }] });

function client(reply: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const ai = createOpenRouter({
    apiKey: "sk-or-test",
    model: MODEL,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return reply();
    },
  });
  return { ai, calls };
}
const request = { name: "email_to_action", schema: { type: "object" }, system: "You draft actions.", user: "Note: hello" };

describe("createOpenRouter", () => {
  it("posts a strict JSON-schema request with require_parameters, response healing, temperature 0 and a timeout, and returns the parsed JSON", async () => {
    const { ai, calls } = client(() => answer('{"action":"none"}'));

    expect(await ai.completeJson(request)).toEqual({ action: "none" });
    expect(ai.model).toBe(MODEL);
    const [{ url, init }] = calls;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer sk-or-test", "Content-Type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({
      model: MODEL,
      temperature: 0,
      messages: [
        { role: "system", content: "You draft actions." },
        { role: "user", content: "Note: hello" },
      ],
      response_format: { type: "json_schema", json_schema: { name: "email_to_action", strict: true, schema: { type: "object" } } },
      provider: { require_parameters: true },
      plugins: [{ id: "response-healing" }],
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["an HTTP error", () => json({ error: { code: 429, message: "Rate limited" } }, 429)],
    ["an error in a 200 body", () => json({ error: { code: 502, message: "Provider returned an error" } })],
    ["an error on the choice", () => json({ choices: [{ message: { content: '{"act' }, finish_reason: "error", error: { code: 502, message: "cut off" } }] })],
    ["content that is not JSON", () => answer("Sure! The action is a correction.")],
    ["no content", () => answer(null)],
    ["a timeout", () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError"))],
  ])("throws AiUnavailableError on %s", async (_, reply) => {
    await expect(client(reply).ai.completeJson(request)).rejects.toThrow(AiUnavailableError);
  });
});

describe("getAi", () => {
  it("is null without an API key, so the AI buttons stay hidden", () => {
    expect(process.env.OPENROUTER_API_KEY).toBe("");
    expect(getAi()).toBeNull();
  });
});
