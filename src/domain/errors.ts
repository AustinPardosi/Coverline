// Named refusals. Messages are plain English; actions show them as they are.
export class DomainError extends Error {}

export class InvalidDateError extends DomainError {
  name = "InvalidDateError";
}
export class SameDateError extends DomainError {
  name = "SameDateError";
}
export class PolicyNotActiveError extends DomainError {
  name = "PolicyNotActiveError";
}
/** Only a cancelled policy can be reinstated. */
export class PolicyNotCancelledError extends DomainError {
  name = "PolicyNotCancelledError";
}
export class PendingPaymentError extends DomainError {
  name = "PendingPaymentError";
}
export class InvalidCoverageError extends DomainError {
  name = "InvalidCoverageError";
}
/** A policy is renewed once. */
export class AlreadyRenewedError extends DomainError {
  name = "AlreadyRenewedError";
}
/** The re-plan inside the transaction differs from what the broker previewed. */
export class PolicyChangedError extends DomainError {
  name = "PolicyChangedError";
  constructor() {
    super("Policy changed, preview again.");
  }
}
/** One customer email, one policyholder login. */
export class EmailTakenError extends DomainError {
  name = "EmailTakenError";
  constructor() {
    super("That email already has a login; use another email");
  }
}
export class NotFoundError extends DomainError {
  name = "NotFoundError";
  constructor(what = "Policy") {
    super(`${what} not found.`);
  }
}
/** Amount due minus pending payments is 0 or less. */
export class NothingToPayError extends DomainError {
  name = "NothingToPayError";
  constructor() {
    super("There is nothing to pay right now.");
  }
}
/** Resend is only for an email that failed; any other one is already on its way or in the sandbox. */
export class EmailNotFailedError extends DomainError {
  name = "EmailNotFailedError";
  constructor() {
    super("Only a failed email can be resent.");
  }
}
/** Mailtrap is not configured or did not answer a read. */
export class MailtrapUnavailableError extends DomainError {
  name = "MailtrapUnavailableError";
}
/** Stripe did not answer; nothing was charged. */
export class StripeUnavailableError extends DomainError {
  name = "StripeUnavailableError";
  constructor(message = "Stripe did not answer, so nothing was charged. Try again.") {
    super(message);
  }
}
/** Stripe answered and said no (a 400): trying again with the same call cannot help. The message carries Stripe's reason. */
export class StripeRefusedError extends DomainError {
  name = "StripeRefusedError";
}
/** OpenRouter is not configured, did not answer in time, or answered something unusable. Everything still works by hand. */
export class AiUnavailableError extends DomainError {
  name = "AiUnavailableError";
  constructor(cause?: unknown) {
    super("AI unavailable, use the form.", { cause }); // the cause goes to the ai_suggestions log, never to the screen
  }
}
