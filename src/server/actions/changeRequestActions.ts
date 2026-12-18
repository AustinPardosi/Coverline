"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/server/auth/guards";
import * as changeRequestService from "@/server/services/changeRequestService";
import { toFailure, type ActionResult } from "./result";

const Message = z.string().trim().min(1, "Say what you would like to change.").max(2000, "Keep it under 2,000 characters.");

/** The policyholder asks for a change on their own policy. */
export async function requestChange(policyId: string, _prev: ActionResult<{ displayId: string }> | null, formData: FormData): Promise<ActionResult<{ displayId: string }>> {
  const session = await requireRole("policyholder");
  const message = Message.safeParse(formData.get("message"));
  if (!message.success) return { ok: false, error: { code: "invalid_input", message: message.error.issues[0].message } };
  if (!session.customerId) return { ok: false, error: { code: "NotFoundError", message: "Policy not found." } };
  try {
    const data = await changeRequestService.requestChange(policyId, message.data, { userId: session.userId, customerId: session.customerId });
    revalidatePath(`/account/policies/${policyId}`);
    revalidatePath("/broker");
    return { ok: true, data };
  } catch (error) {
    return toFailure(error);
  }
}

const Close = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("done"), note: z.string().trim().max(1000, "Keep the note under 1,000 characters.").default("") }),
  z.object({ outcome: z.literal("declined"), note: z.string().trim().min(1, "Say why: the policyholder reads this note.").max(1000, "Keep the note under 1,000 characters.") }),
]);

/** The broker closes a request: done (after making the change) or declined, with a note the policyholder reads. */
export async function resolveChangeRequest(policyId: string, requestId: string, _prev: ActionResult<null> | null, formData: FormData): Promise<ActionResult<null>> {
  const session = await requireRole("broker");
  if (!z.uuid().safeParse(policyId).success || !z.uuid().safeParse(requestId).success) return { ok: false, error: { code: "NotFoundError", message: "Change request not found." } };
  const close = Close.safeParse(Object.fromEntries(formData));
  if (!close.success) return { ok: false, error: { code: "invalid_input", message: close.error.issues[0].message } };
  try {
    await changeRequestService.resolveChangeRequest(requestId, policyId, close.data, session.userId); // closing a closed request again changes nothing
  } catch (error) {
    return toFailure(error);
  }
  revalidatePath(`/broker/policies/${policyId}`);
  revalidatePath("/broker");
  return { ok: true, data: null };
}
