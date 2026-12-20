/**
 * Pure confirmation-state transitions. This module never calls a business
 * mutation and never decides that an ambiguous operation succeeded.
 *
 * A transition changes confirmation metadata only. Business idempotency and
 * reconciliation require a separate, verified backend interface.
 */

export const MUTATION_STATES = Object.freeze([
  "not_started",
  "in_flight",
  "succeeded",
  "failed",
  "unknown",
  "not_requested",
]);

const ALLOWED_TRANSITIONS = Object.freeze({
  not_started: new Set(["in_flight", "not_requested", "unknown"]),
  in_flight: new Set(["succeeded", "failed", "unknown"]),
  // Unknown is terminal for this local state machine. Resolving it requires a
  // separately verified backend result and an explicit new transition API.
  succeeded: new Set(),
  failed: new Set(),
  unknown: new Set(),
  not_requested: new Set(),
});

function invalidTransition(message) {
  const error = new Error(message);
  error.code = "invalid_confirmation_transition";
  return error;
}

/** Build the consumed/not_started record without invoking any callback. */
export function consumeConfirmationRecord(record, consumedAt) {
  if (!record || record.status !== "pending" ||
      record.mutation?.state !== "not_started" ||
      !Number.isSafeInteger(consumedAt) || consumedAt < 0) {
    throw invalidTransition("confirmation is not pending/not_started");
  }
  return {
    ...record,
    status: "consumed",
    consumedAt,
    mutation: { ...record.mutation },
  };
}

/**
 * Return a new record for an allowed metadata transition. The input record is
 * not mutated. The caller must still perform a fresh ETag compare-and-put.
 */
export function transitionConfirmationRecord(record, {
  from,
  to,
  updatedAt,
} = {}) {
  if (!record || record.status !== "consumed" ||
      !MUTATION_STATES.includes(record.mutation?.state) ||
      record.mutation.state !== from ||
      !MUTATION_STATES.includes(to) ||
      !ALLOWED_TRANSITIONS[from]?.has(to) ||
      !Number.isSafeInteger(updatedAt) || updatedAt < 0) {
    throw invalidTransition("invalid confirmation mutation transition");
  }
  return {
    ...record,
    mutation: {
      ...record.mutation,
      state: to,
      updatedAt,
    },
  };
}

/** Read-only projection used by reconciliation; it contains no raw inputs. */
export function confirmationReconciliationView(record, etag) {
  if (!record || typeof etag !== "string" || !etag) {
    throw invalidTransition("invalid confirmation reconciliation snapshot");
  }
  return {
    operationKey: record.operationKey,
    nonce: record.nonce,
    status: record.status,
    mutationState: record.mutation.state,
    consumedAt: record.consumedAt,
    expiresAt: record.expiresAt,
    etag,
  };
}
