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
