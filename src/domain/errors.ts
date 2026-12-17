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
export class PendingPaymentError extends DomainError {
  name = "PendingPaymentError";
}
export class InvalidCoverageError extends DomainError {
  name = "InvalidCoverageError";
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
/** Stripe did not answer; nothing was charged. */
export class StripeUnavailableError extends DomainError {
  name = "StripeUnavailableError";
  constructor(message = "Stripe did not answer, so nothing was charged. Try again.") {
    super(message);
  }
}
