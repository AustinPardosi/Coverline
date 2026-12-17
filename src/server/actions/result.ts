import { DomainError } from "@/domain/errors";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

/** A named refusal keeps its plain-English message; anything else is logged and stays generic. */
export function toFailure(error: unknown): { ok: false; error: { code: string; message: string } } {
  if (error instanceof DomainError) return { ok: false, error: { code: error.name, message: error.message } };
  console.error(error);
  return { ok: false, error: { code: "unexpected", message: "Something went wrong and nothing was saved. Try again." } };
}
