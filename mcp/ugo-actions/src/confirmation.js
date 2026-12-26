import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  ConfirmationError,
  NULL_ETAG,
  StorePreconditionError,
  StoreTimeoutError,
  StoreUnavailableError,
  assertConfirmationStore,
} from "./confirmationStore.js";
import {
  consumeConfirmationRecord,
  confirmationReconciliationView,
  transitionConfirmationRecord,
} from "./confirmationReconciliation.js";

async function createDefaultRequestStateCodec({ key, ttlSeconds }) {
  const { createRequestStateCodec } = await import("@modelcontextprotocol/server");
  return createRequestStateCodec({ key, ttlSeconds });
}

export const CONFIRMATION_TTL_SECONDS = 300;
const MAX_PENDING_CONFIRMATIONS = 1_000;

// Fail-closed, process-local ambiguity cache. It never authorizes a consume;
// it only prevents another manager using the same store object from retrying
// a nonce whose previous write result was ambiguous. It is not distributed
// persistence and must not be treated as a substitute for reconciliation.
const ambiguityByStore = new WeakMap();
function ambiguityStateFor(store) {
  let state = ambiguityByStore.get(store);
  if (!state) {
    state = { nonces: new Set(), operations: new Set() };
    ambiguityByStore.set(store, state);
  }
  return state;
}

function canonicalJson(value, path = "$") {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`${path} must be finite`);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry, index) => canonicalJson(entry, `${path}[${index}]`)).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.keys(value).sort().map((key) => {
      if (value[key] === undefined || typeof value[key] === "function" || typeof value[key] === "symbol") {
        throw new TypeError(`${path}.${key} is not JSON serializable`);
      }
      return `${JSON.stringify(key)}:${canonicalJson(value[key], `${path}.${key}`)}`;
    });
    return `{${entries.join(",")}}`;
  }
  throw new TypeError(`${path} is not JSON serializable`);
}

function equalTags(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function principalMaterial(principal) {
  if (typeof principal === "string") return principal;
  if (!principal || typeof principal !== "object" || Array.isArray(principal)) {
    throw new TypeError("confirmation principal is required");
  }
  // Only known identity fields are accepted. In particular, arbitrary objects
  // must not be able to smuggle credentials into the signed payload.
  const material = {
    kind: principal.kind || "http",
    token: principal.token || "",
    clientId: principal.clientId || "",
    userId: principal.userId || principal.extra?.userId || "",
    sessionId: principal.sessionId || principal.extra?.sessionId || "",
  };
  if (!material.token && !material.clientId && !material.userId && !material.sessionId) {
    throw new TypeError("confirmation principal is required");
  }
  return canonicalJson(material);
}

/**
 * Server-owned confirmation state. The wire value is signed, not encrypted;
 * payloads therefore contain only random nonces and keyed tags, never tokens,
 * keys, addresses or other credentials.
 */
function createLegacyConfirmationManager({
  secret = randomBytes(32),
  ttlSeconds = CONFIRMATION_TTL_SECONDS,
  now = () => Date.now(),
  pending = new Map(),
} = {}) {
  if (!Number.isFinite(ttlSeconds)) throw new TypeError("confirmation TTL must be finite");
  let codecPromise;
  let beginInFlight = false;
  const verifiedPayloads = new Map();
  const getCodec = () => {
    if (!codecPromise) codecPromise = createDefaultRequestStateCodec({ key: secret, ttlSeconds });
    return codecPromise;
  };
  const key = Buffer.from(secret);
  const tag = (domain, value) => createHmac("sha256", key)
    .update(`${domain}\0${value}`)
    .digest("base64url");
  const principalTag = principal => tag("principal", principalMaterial(principal));
  const operationTag = (tool, input) => tag(
    "operation",
    `${tool}\0${canonicalJson(input)}`
  );

  function prune() {
    const timestamp = now();
    for (const [nonce, record] of pending) {
      if (record.used || record.expiresAt <= timestamp) pending.delete(nonce);
    }
    if (pending.size > MAX_PENDING_CONFIRMATIONS) {
      throw new Error("confirmation_pending_limit");
    }
  }

  function recordFor(payload, principal) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
        payload.version !== 1 || typeof payload.nonce !== "string" ||
        typeof payload.tool !== "string" || typeof payload.operation !== "string" ||
        typeof payload.principal !== "string") {
      throw new Error("invalid_confirmation_state");
    }
    const timestamp = now();
    const record = pending.get(payload.nonce);
    if (!record || record.used || record.expiresAt <= timestamp ||
        record.tool !== payload.tool || record.operation !== payload.operation ||
        !equalTags(record.principal, payload.principal) ||
        !equalTags(payload.principal, principalTag(principal)) ||
        !equalTags(payload.operation, operationTag(payload.tool, record.input))) {
      throw new Error("invalid_confirmation_state");
    }
    return record;
  }

  function payloadFingerprint(payload) {
    try {
      return canonicalJson(payload);
    } catch {
      throw new Error("invalid_confirmation_state");
    }
  }

  return {
    /** Issue a fresh server request and bind it to one exact tool input. */
    async begin({ tool, input, principal }) {
      // Reject overlapping emissions instead of allowing two callers to
      // install pending nonces while the asynchronous codec is running.
      if (beginInFlight) throw new Error("confirmation_begin_conflict");
      beginInFlight = true;
      try {
        if (typeof tool !== "string" || !tool) throw new TypeError("confirmation tool is required");
        prune();
        const principalHash = principalTag(principal);
        const operation = operationTag(tool, input);
        const nonce = randomUUID();
        const previousKey = `${principalHash}:${tool}:${operation}`;
        for (const [oldNonce, record] of pending) {
          if (record.key === previousKey) {
            record.used = true;
            pending.delete(oldNonce);
            verifiedPayloads.delete(oldNonce);
          }
        }
        const payload = {
          version: 1,
          nonce,
          tool,
          operation,
          principal: principalHash,
        };
        const state = await (await getCodec()).mint(payload);
        pending.set(nonce, {
          ...payload,
          key: previousKey,
          input,
          expiresAt: now() + ttlSeconds * 1_000,
          used: false,
        });
        return state;
      } finally {
        beginInFlight = false;
      }
    },

    /** SDK requestState.verify hook. It does not consume the pending request. */
    async verify(state, principal) {
      if (typeof state !== "string") throw new Error("invalid_confirmation_state");
      const payload = await (await getCodec()).verify(state);
      recordFor(payload, principal);
      verifiedPayloads.set(payload.nonce, payloadFingerprint(payload));
      return payload;
    },

    /**
     * Consume only a payload already verified by the SDK hook. Direct handler
     * calls with a raw wire string therefore cannot pass this boundary.
     */
    consumeVerified(payload, { tool, input, principal }) {
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("invalid_confirmation_state");
      }
      if (verifiedPayloads.get(payload.nonce) !== payloadFingerprint(payload)) {
        throw new Error("confirmation_verification_required");
      }
      if (payload.tool !== tool || !equalTags(payload.operation, operationTag(tool, input))) {
        throw new Error("confirmation_operation_mismatch");
      }
      const record = recordFor(payload, principal);
      // Mark before invoking the mutator: a response, including an invalid or
      // declined one, makes this confirmation single-use and prevents replay.
      record.used = true;
      pending.delete(payload.nonce);
      return true;
    },

    close() {
      pending.clear();
      verifiedPayloads.clear();
    },
  };
}

const STORE_PAYLOAD_FIELDS = new Set([
  "version",
  "nonce",
  "tool",
  "operation",
  "principal",
]);
const STORE_RECORD_FIELDS = new Set([
  "version",
  "operationKey",
  "nonce",
  "principalTag",
  "tool",
  "operationTag",
  "status",
  "createdAt",
  "expiresAt",
  "consumedAt",
  "mutation",
]);
const STORE_MUTATION_FIELDS = new Set(["key", "state", "updatedAt"]);
const STORE_MUTATION_STATES = new Set([
  "not_started",
  "in_flight",
  "succeeded",
  "failed",
  "unknown",
  "not_requested",
]);
const STORE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isStoreObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStoreTag(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
}

function invalidConfirmationState() {
  return new ConfirmationError("invalid_confirmation_state", "invalid confirmation state");
}

function expiredConfirmationState() {
  return new ConfirmationError("confirmation_expired", "confirmation has expired");
}

function normalizeStoreSecret(secret) {
  if (secret === undefined || secret === null) {
    throw new ConfirmationError(
      "confirmation_secret_required",
      "an explicit HMAC secret is required when a store is injected"
    );
  }
  let normalized;
  try {
    normalized = Buffer.from(secret);
  } catch {
    throw new ConfirmationError("confirmation_secret_invalid", "invalid HMAC secret");
  }
  if (normalized.length < 32) {
    throw new ConfirmationError("confirmation_secret_invalid", "HMAC secret must contain at least 32 bytes");
  }
  return normalized;
}

function normalizeStoreSnapshot(snapshot) {
  if (!isStoreObject(snapshot) || typeof snapshot.etag !== "string" || !snapshot.etag) {
    throw invalidConfirmationState();
  }
  const value = Object.prototype.hasOwnProperty.call(snapshot, "value")
    ? snapshot.value
    : snapshot.record;
  if (value !== null && !isStoreObject(value)) throw invalidConfirmationState();
  if (value === undefined) throw invalidConfirmationState();
  return { value, etag: snapshot.etag };
}

/**
 * Manager asíncrono backed by an injected ConfirmationStore.
 *
 * The legacy manager above remains unchanged for existing local callers. This
 * mode never generates a secret: both the codec key and all tags use the
 * explicitly injected secret. The JSON record contains tags and metadata only;
 * raw tokens, raw principal identifiers and canonical inputs are never stored
 * in that record. The proposed SQL adapter keeps only separate UUID ownership
 * columns for authorization and never persists an access token or HMAC key.
 */
export function createStoreConfirmationManager(options = {}) {
  const store = options.store || options.confirmationStore;
  assertConfirmationStore(store);
  const secret = normalizeStoreSecret(options.secret);
  const ttlSeconds = options.ttlSeconds ?? CONFIRMATION_TTL_SECONDS;
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > CONFIRMATION_TTL_SECONDS) {
    throw new ConfirmationError("confirmation_ttl_invalid", "confirmation TTL must be positive and at most 300 seconds");
  }
  const ttlMs = ttlSeconds * 1000;
  const now = options.now || (() => Date.now());
  if (typeof now !== "function") throw new TypeError("now must be a function");
  const createNonce = options.createNonce || randomUUID;
  if (typeof createNonce !== "function") throw new TypeError("createNonce must be a function");
  const injectedCodec = options.codec || null;
  if (injectedCodec && (typeof injectedCodec.mint !== "function" || typeof injectedCodec.verify !== "function")) {
    throw new ConfirmationError("confirmation_codec_invalid", "invalid confirmation codec");
  }

  let codecPromise;
  // A payload is consumable only after this manager's verify hook accepted it.
  // The fingerprint also accepts a cloned object returned by an SDK adapter.
  const verifiedPayloads = new Map();
  const ambiguity = ambiguityStateFor(store);
  const ambiguousNonces = ambiguity.nonces;
  const ambiguousOperations = ambiguity.operations;
  const markAmbiguous = (operation, nonce) => {
    ambiguousNonces.add(nonce);
    ambiguousOperations.add(operation);
  };
  const isWriteConflict = error =>
    error instanceof StorePreconditionError ||
    error?.code === "store_precondition_failed" ||
    error?.code === "confirmation_etag_conflict";
  const markAmbiguousWrite = (error, operation, nonce) => {
    // A precondition failure is known not to have written. Timeouts and other
    // errors remain ambiguous because the write may have been applied.
    if (!isWriteConflict(error)) markAmbiguous(operation, nonce);
  };
  const getCodec = async () => {
    if (injectedCodec) return injectedCodec;
    if (!codecPromise) {
      codecPromise = createDefaultRequestStateCodec({ key: secret, ttlSeconds });
    }
    return codecPromise;
  };

  const tag = (domain, value) => createHmac("sha256", secret)
    .update(`${domain}\0${value}`)
    .digest("base64url");
  const principalTag = principal => tag("principal", principalMaterial(principal));
  const operationTag = (tool, input) => tag(
    "operation",
    `${tool}\0${canonicalJson(input)}`
  );
  const operationKey = (principal, tool, operation) => tag(
    "operation-key",
    `${principal}\0${tool}\0${operation}`
  );
  const mutationKey = (operation, nonce) => tag("mutation", `${operation}\0${nonce}`);
  // Stable, operation-scoped write capability for stores that can enforce it
  // server-side. It is derived from the manager secret and is never put in the
  // signed wire payload. Unlike mutation.key, it survives nonce replacement.
  const writeProof = operation => tag("write", operation);

  function validatePayload(payload) {
    if (!isStoreObject(payload) || payload.version !== 1 ||
        Object.keys(payload).some(key => !STORE_PAYLOAD_FIELDS.has(key)) ||
        typeof payload.nonce !== "string" || !STORE_UUID_RE.test(payload.nonce) ||
        typeof payload.tool !== "string" || !payload.tool ||
        !isStoreTag(payload.operation) || !isStoreTag(payload.principal)) {
      throw invalidConfirmationState();
    }
  }

  function assertNotAmbiguous(nonce, operation) {
    if (ambiguousNonces.has(nonce) || (operation && ambiguousOperations.has(operation))) {
      throw new ConfirmationError(
        "confirmation_reconciliation_required",
        "confirmation consumption is ambiguous; reconciliation is required"
      );
    }
  }

  function requireVerifiedPayload(payload, { allowAmbiguous = false } = {}) {
    validatePayload(payload);
    const operation = operationKey(payload.principal, payload.tool, payload.operation);
    if (!allowAmbiguous) assertNotAmbiguous(payload.nonce, operation);
    let fingerprint;
    try {
      fingerprint = canonicalJson(payload);
    } catch {
      throw invalidConfirmationState();
    }
    if (verifiedPayloads.get(payload.nonce) !== fingerprint) {
      throw new ConfirmationError(
        "confirmation_verification_required",
        "confirmation payload must be verified by this manager"
      );
    }
  }

  function validateRecord(record, binding, { requireNonce = false } = {}) {
    if (!isStoreObject(record) || record.version !== 1 ||
        Object.keys(record).some(key => !STORE_RECORD_FIELDS.has(key)) ||
        !isStoreTag(record.operationKey) ||
        typeof record.nonce !== "string" || !STORE_UUID_RE.test(record.nonce) ||
        !isStoreTag(record.principalTag) ||
        typeof record.tool !== "string" || !record.tool ||
        !isStoreTag(record.operationTag) ||
        (record.status !== "pending" && record.status !== "consumed") ||
        !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 ||
        !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= record.createdAt ||
        !isStoreObject(record.mutation) ||
        Object.keys(record.mutation).some(key => !STORE_MUTATION_FIELDS.has(key)) ||
        !isStoreTag(record.mutation.key) ||
        !STORE_MUTATION_STATES.has(record.mutation.state) ||
        (record.mutation.updatedAt !== null &&
          (!Number.isSafeInteger(record.mutation.updatedAt) || record.mutation.updatedAt < 0)) ||
        (record.status === "pending" && record.consumedAt !== null) ||
        (record.status === "consumed" &&
          (!Number.isSafeInteger(record.consumedAt) || record.consumedAt < 0))) {
      throw invalidConfirmationState();
    }
    if (record.status === "pending" &&
        (record.mutation.state !== "not_started" || record.mutation.updatedAt !== null)) {
      throw invalidConfirmationState();
    }
    if (record.status === "consumed" && record.mutation.state === "not_started" &&
        record.mutation.updatedAt !== null) {
      throw invalidConfirmationState();
    }
    if (record.status === "consumed" && record.mutation.state !== "not_started" &&
        !Number.isSafeInteger(record.mutation.updatedAt)) {
      throw invalidConfirmationState();
    }
    if (record.status === "consumed" && record.consumedAt < record.createdAt) {
      throw invalidConfirmationState();
    }
    if (binding.operationKey !== record.operationKey ||
        binding.principalTag !== record.principalTag ||
        binding.tool !== record.tool ||
        binding.operationTag !== record.operationTag ||
        (requireNonce && binding.nonce !== record.nonce)) {
      throw invalidConfirmationState();
    }
    if (!equalTags(record.mutation.key, mutationKey(record.operationKey, record.nonce))) {
      throw invalidConfirmationState();
    }
    if (record.expiresAt - record.createdAt !== ttlMs) throw invalidConfirmationState();
  }

  function mapStoreError(error, { write = false, operation = "write" } = {}) {
    if (isWriteConflict(error)) {
      return new ConfirmationError("confirmation_etag_conflict", "confirmation ETag conflict");
    }
    const ambiguousCode = operation === "consumption"
      ? "confirmation_consumption_ambiguous"
      : operation === "mutation"
        ? "confirmation_mutation_ambiguous"
        : "confirmation_write_ambiguous";
    if (error instanceof StoreTimeoutError || error?.ambiguous === true) {
      return new ConfirmationError(
        write ? ambiguousCode : "confirmation_store_ambiguous",
        write ? "confirmation write result is ambiguous" : "confirmation store result is ambiguous",
        { ambiguous: true }
      );
    }
    if (error instanceof StoreUnavailableError || error?.code === "store_unavailable") {
      return new ConfirmationError(
        "confirmation_store_unavailable",
        "confirmation store is unavailable",
        { ambiguous: write }
      );
    }
    return new ConfirmationError(
      write ? ambiguousCode : "confirmation_store_error",
      write ? "confirmation write result is ambiguous" : "confirmation store operation failed",
      { ambiguous: write }
    );
  }

  const contextForStore = context =>
    store.requiresPrincipalContext === true ? context : undefined;

  async function getStoreSnapshot(operation, context) {
    try {
      return normalizeStoreSnapshot(await store.get(operation, contextForStore(context)));
    } catch (error) {
      if (error instanceof ConfirmationError && error.code === "invalid_confirmation_state") throw error;
      throw mapStoreError(error);
    }
  }

  async function getUsableCodec() {
    try {
      return await getCodec();
    } catch {
      throw new ConfirmationError(
        "confirmation_codec_unavailable",
        "confirmation codec is unavailable"
      );
    }
  }

  async function readForOperation(payload, context) {
    const { tool, input, principal } = context;
    validatePayload(payload);
    let expectedOperation;
    let expectedPrincipal;
    try {
      expectedOperation = operationTag(tool, input);
      expectedPrincipal = principalTag(principal);
    } catch {
      throw invalidConfirmationState();
    }
    if (payload.tool !== tool || !equalTags(payload.operation, expectedOperation)) {
      throw new ConfirmationError(
        "confirmation_operation_mismatch",
        "confirmation operation does not match tool and arguments"
      );
    }
    if (!equalTags(payload.principal, expectedPrincipal)) throw invalidConfirmationState();
    const key = operationKey(payload.principal, payload.tool, payload.operation);
    const storeContext = {
      ...context,
      principalTag: payload.principal,
      writeProof: writeProof(key),
    };
    const snapshot = await getStoreSnapshot(key, storeContext);
    if (snapshot.value === null) throw invalidConfirmationState();
    validateRecord(snapshot.value, {
      operationKey: key,
      principalTag: payload.principal,
      tool: payload.tool,
      operationTag: payload.operation,
      nonce: payload.nonce,
    }, { requireNonce: true });
    return { key, snapshot, record: snapshot.value, storeContext };
  }

  async function transitionMutation(payload, context, { from, to, allowAmbiguous = false }) {
    requireVerifiedPayload(payload, { allowAmbiguous });
    const { key, snapshot, record, storeContext } = await readForOperation(payload, context);
    let next;
    try {
      next = transitionConfirmationRecord(record, {
        from,
        to,
        updatedAt: now(),
      });
    } catch {
      throw new ConfirmationError(
        "confirmation_reconciliation_required",
        "confirmation mutation state does not allow this transition"
      );
    }
    try {
      const written = normalizeStoreSnapshot(
        await store.compareAndPut(key, snapshot.etag, next, contextForStore(storeContext))
      );
      if (!written.value) throw new Error("invalid confirmation mutation response");
      validateRecord(written.value, {
        operationKey: record.operationKey,
        principalTag: record.principalTag,
        tool: record.tool,
        operationTag: record.operationTag,
        nonce: record.nonce,
      }, { requireNonce: true });
      if (written.value.status !== "consumed" ||
          written.value.mutation?.state !== to ||
          written.value.mutation?.updatedAt !== next.mutation.updatedAt) {
        throw new Error("invalid confirmation mutation response");
      }
      return confirmationReconciliationView(written.value, written.etag);
    } catch (error) {
      // The metadata write may have been applied. Do not retry it blindly.
      markAmbiguousWrite(error, key, payload.nonce);
      throw mapStoreError(error, { write: true, operation: "mutation" });
    }
  }

  return {
    async begin({ tool, input, principal }) {
      if (typeof tool !== "string" || !tool) throw new TypeError("confirmation tool is required");
      // Load the codec before writing so a missing SDK cannot leave a pending
      // record that the caller never received.
      const codec = await getUsableCodec();
      const principalHash = principalTag(principal);
      const operation = operationTag(tool, input);
      const key = operationKey(principalHash, tool, operation);
      const storeContext = {
        principal,
        principalTag: principalHash,
        writeProof: writeProof(key),
      };
      if (ambiguousOperations.has(key)) {
        throw new ConfirmationError(
          "confirmation_reconciliation_required",
          "an ambiguous operation requires reconciliation before a new generation"
        );
      }
      const nonce = createNonce();
      if (typeof nonce !== "string" || !STORE_UUID_RE.test(nonce)) {
        throw new ConfirmationError("confirmation_nonce_invalid", "invalid confirmation nonce");
      }
      const createdAt = now();
      const payload = {
        version: 1,
        nonce,
        tool,
        operation,
        principal: principalHash,
      };
      const record = {
        version: 1,
        operationKey: key,
        nonce,
        principalTag: principalHash,
        tool,
        operationTag: operation,
        status: "pending",
        createdAt,
        expiresAt: createdAt + ttlMs,
        consumedAt: null,
        mutation: {
          key: mutationKey(key, nonce),
          state: "not_started",
          updatedAt: null,
        },
      };

      const current = await getStoreSnapshot(key, storeContext);
      if (current.value === null) {
        try {
          const written = normalizeStoreSnapshot(
            await store.compareAndPut(key, NULL_ETAG, record, contextForStore(storeContext))
          );
          validateRecord(written.value, {
            operationKey: key,
            principalTag: principalHash,
            tool,
            operationTag: operation,
            nonce,
          }, { requireNonce: true });
          if (written.value.status !== "pending" || written.value.mutation.state !== "not_started") {
            throw new Error("invalid confirmation creation response");
          }
        } catch (error) {
          markAmbiguousWrite(error, key, nonce);
          throw mapStoreError(error, { write: true });
        }
      } else {
        validateRecord(current.value, {
          operationKey: key,
          principalTag: principalHash,
          tool,
          operationTag: operation,
        });
        if (current.value.status !== "pending" || current.value.mutation.state !== "not_started") {
          throw new ConfirmationError(
            "confirmation_reconciliation_required",
            "a consumed confirmation requires reconciliation"
          );
        }
        try {
          const written = normalizeStoreSnapshot(
            await store.compareAndPut(key, current.etag, record, contextForStore(storeContext))
          );
          validateRecord(written.value, {
            operationKey: key,
            principalTag: principalHash,
            tool,
            operationTag: operation,
            nonce,
          }, { requireNonce: true });
          if (written.value.status !== "pending" || written.value.mutation.state !== "not_started") {
            throw new Error("invalid confirmation replacement response");
          }
        } catch (error) {
          markAmbiguousWrite(error, key, nonce);
          throw mapStoreError(error, { write: true });
        }
      }

      try {
        return await codec.mint(payload);
      } catch {
        markAmbiguous(key, nonce);
        throw new ConfirmationError("confirmation_state_mint_failed", "could not mint confirmation state");
      }
    },

    async verify(state, principal) {
      if (typeof state !== "string") throw invalidConfirmationState();
      const codec = await getUsableCodec();
      let payload;
      try {
        payload = await codec.verify(state);
      } catch {
        throw invalidConfirmationState();
      }
      validatePayload(payload);
      const key = operationKey(payload.principal, payload.tool, payload.operation);
      assertNotAmbiguous(payload.nonce, key);
      let expectedPrincipal;
      try {
        expectedPrincipal = principalTag(principal);
      } catch {
        throw invalidConfirmationState();
      }
      if (!equalTags(payload.principal, expectedPrincipal)) throw invalidConfirmationState();
      const snapshot = await getStoreSnapshot(key, {
        principal,
        principalTag: payload.principal,
        writeProof: writeProof(key),
      });
      if (snapshot.value === null) throw invalidConfirmationState();
      validateRecord(snapshot.value, {
        operationKey: key,
        principalTag: payload.principal,
        tool: payload.tool,
        operationTag: payload.operation,
        nonce: payload.nonce,
      }, { requireNonce: true });
      if (snapshot.value.status !== "pending" || snapshot.value.mutation.state !== "not_started") {
        throw invalidConfirmationState();
      }
      if (snapshot.value.expiresAt <= now()) throw expiredConfirmationState();
      verifiedPayloads.set(payload.nonce, canonicalJson(payload));
      return payload;
    },

    async consumeVerified(payload, context) {
      requireVerifiedPayload(payload);
      const { key, snapshot, record, storeContext } = await readForOperation(payload, context);
      if (record.status !== "pending" || record.mutation.state !== "not_started") {
        throw invalidConfirmationState();
      }
      const consumedAt = now();
      if (record.expiresAt <= consumedAt) throw expiredConfirmationState();
      const next = consumeConfirmationRecord(record, consumedAt);
      try {
        const written = normalizeStoreSnapshot(
          await store.compareAndPut(key, snapshot.etag, next, contextForStore(storeContext))
        );
        if (!written.value) throw new Error("invalid confirmation consumption response");
        validateRecord(written.value, {
          operationKey: record.operationKey,
          principalTag: record.principalTag,
          tool: record.tool,
          operationTag: record.operationTag,
          nonce: record.nonce,
        }, { requireNonce: true });
        if (written.value.status !== "consumed" ||
            written.value.mutation?.state !== "not_started") {
          throw new Error("invalid confirmation consumption response");
        }
      } catch (error) {
        // A write can be applied even when its response is lost. Never retry
        // this nonce automatically or invoke a business callback.
        markAmbiguousWrite(error, key, payload.nonce);
        throw mapStoreError(error, { write: true, operation: "consumption" });
      }
      return true;
    },

    /** Claim metadata before an accepted business callback. No callback runs here. */
    async claimMutation(payload, context) {
      return transitionMutation(payload, context, {
        from: "not_started",
        to: "in_flight",
      });
    },

    /** Record that a declined/invalid response did not request a mutation. */
    async markNotRequested(payload, context) {
      return transitionMutation(payload, context, {
        from: "not_started",
        to: "not_requested",
      });
    },

    /**
     * Record an explicitly observed business result. `result` must be
     * `succeeded` or `failed`; this method does not invoke or verify a backend.
     */
    async completeMutation(payload, context, result) {
      if (result !== "succeeded" && result !== "failed") {
        throw new ConfirmationError(
          "confirmation_mutation_result_invalid",
          "mutation result must be succeeded or failed"
        );
      }
      return transitionMutation(payload, context, {
        from: "in_flight",
        to: result,
      });
    },

    /**
     * Explicitly mark an ambiguous metadata state. No business callback is
     * invoked. A known in_flight state must not be overwritten automatically.
     */
    async markUnknown(payload, context, { expectedState } = {}) {
      if (expectedState !== "not_started" && expectedState !== "in_flight") {
        throw new ConfirmationError(
          "confirmation_reconciliation_required",
          "expectedState is required for an explicit unknown transition"
        );
      }
      return transitionMutation(payload, context, {
        from: expectedState,
        to: "unknown",
        allowAmbiguous: true,
      });
    },

    /** Read-only reconciliation; it never invokes or retries a business mutation. */
    async reconcile(payload, { tool, input, principal }) {
      // A decoded wire object is not proof of manager verification. This
      // read-only path must not become a side door for forged store metadata.
      requireVerifiedPayload(payload, { allowAmbiguous: true });
      const { snapshot, record } = await readForOperation(payload, { tool, input, principal });
      return confirmationReconciliationView(record, snapshot.etag);
    },

    async close() {
      // An injected store can be shared by several managers; do not close it here.
    },
  };
}

/**
 * Public factory. Supplying a store opts into the async, explicit-secret mode.
 * Omitting it preserves the legacy local manager for existing callers.
 */
export function createConfirmationManager(options = {}) {
  const hasStore = options && (
    Object.prototype.hasOwnProperty.call(options, "store") ||
    Object.prototype.hasOwnProperty.call(options, "confirmationStore")
  );
  if (hasStore) return createStoreConfirmationManager(options);
  return createLegacyConfirmationManager(options);
}
