"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/server/auth/guards";
import * as aiService from "@/server/services/aiService";
import { toFailure, type ActionResult } from "./result";

const Note = z.string().trim().min(1, "Paste the customer's note first.").max(4000, "Keep the note under 4,000 characters.");

/** Email to action: a usable suggestion reopens the policy with its dialog pre-filled; otherwise say why, next to the note. */
export async function suggestFromNote(policyId: string, _prev: ActionResult<never> | null, formData: FormData): Promise<ActionResult<never>> {
  const session = await requireRole("broker");
  const note = Note.safeParse(formData.get("note"));
  if (!note.success) return { ok: false, error: { code: "invalid_input", message: note.error.issues[0].message } };
  let suggestionId: string;
  try {
    const result = await aiService.suggestFromNote(policyId, note.data, session.userId);
    if (result.status === "unclear") return { ok: false, error: { code: "unclear", message: result.message } };
    suggestionId = result.suggestion.id;
  } catch (error) {
    return toFailure(error);
  }
  redirect(`/broker/policies/${policyId}?suggestion=${suggestionId}`);
}
