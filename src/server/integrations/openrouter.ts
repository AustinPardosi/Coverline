// OpenRouter chat completions with a strict JSON schema. Server only: the key never reaches the browser.
import { AiUnavailableError } from "@/domain/errors";

export type JsonRequest = { name: string; schema: object; system: string; user: string };

/** The part of OpenRouter a service uses; the real API fits it and a test passes a fake. */
export type AiClient = { model: string; completeJson(request: JsonRequest): Promise<unknown> };

const URL = "https://openrouter.ai/api/v1/chat/completions";

export function createOpenRouter({ apiKey, model, fetch = globalThis.fetch }: { apiKey: string; model: string; fetch?: typeof globalThis.fetch }): AiClient {
  return {
    model,
    async completeJson({ name, schema, system, user }) {
      try {
        const response = await fetch(URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            temperature: 0,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
            provider: { require_parameters: true }, // only endpoints that support the schema
            plugins: [{ id: "response-healing" }], // repairs broken JSON (non-streaming only)
          }),
          signal: AbortSignal.timeout(10_000),
        });
        const body = await response.json();
        // OpenRouter can report an error inside a 200, on the body or on the choice.
        const error = body?.error ?? body?.choices?.[0]?.error;
        const content = body?.choices?.[0]?.message?.content;
        if (!response.ok || error || typeof content !== "string") throw new Error(error?.message ?? `OpenRouter answered ${response.status}`);
        return JSON.parse(content);
      } catch (cause) {
        console.error("OpenRouter call failed:", cause instanceof Error ? cause.message : cause);
        throw new AiUnavailableError();
      }
    },
  };
}

/** OpenRouter, or null when OPENROUTER_API_KEY or OPENROUTER_MODEL is unset: then the AI buttons are hidden. */
export function getAi(): AiClient | null {
  const apiKey = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL;
  return apiKey && model ? createOpenRouter({ apiKey, model }) : null;
}
