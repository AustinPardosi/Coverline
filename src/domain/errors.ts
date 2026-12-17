// Named refusals. Messages are plain English; actions show them as they are.
export class InvalidDateError extends Error {
  name = "InvalidDateError";
}
export class SameDateError extends Error {
  name = "SameDateError";
}
export class PolicyNotActiveError extends Error {
  name = "PolicyNotActiveError";
}
export class PendingPaymentError extends Error {
  name = "PendingPaymentError";
}
export class InvalidCoverageError extends Error {
  name = "InvalidCoverageError";
}
