import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  createConfirmationManager,
  createStoreConfirmationManager,
} from "../src/confirmation.js";
import {
  NULL_ETAG,
  StorePreconditionError,
  StoreTimeoutError,
  StoreUnavailableError,
} from "../src/confirmationStore.js";
import { createLocalConfirmationStore } from "../src/localConfirmationStore.js";

// Synthetic test configuration only. These values are not credentials and are
// never printed by the tests or persisted in confirmation records.
const SECRET_A = Buffer.alloc(32, 0x11);
const SECRET_B = Buffer.alloc(32, 0x22);
const PRINCIPAL = {
  kind: "http",
  token: "synthetic-token-not-a-secret",
  clientId: "synthetic-client",
  userId: "synthetic-user",
  sessionId: "synthetic-session",
};
const OTHER_PRINCIPAL = { ...PRINCIPAL, token: "synthetic-other-token" };
const TOOL = "ugo_send_service_message";
const INPUT = { serviceId: "service-1", content: "synthetic" };
const NONCE_1 = "00000000-0000-4000-8000-000000000001";
const NONCE_2 = "00000000-0000-4000-8000-000000000002";

function syntheticCodec(secret, ttlSeconds, now) {
  const key = Buffer.from(secret);
  const sign = value => createHmac("sha256", key).update(value).digest("base64url");
  return {
    async mint(payload) {
      const body = Buffer.from(JSON.stringify({
        payload,
        expiresAt: now() + ttlSeconds * 1000,
      })).toString("base64url");
      return `${body}.${sign(body)}`;
    },
    async verify(state) {
      const parts = state.split(".");
      if (parts.length !== 2) throw new Error("invalid synthetic state");
      const [body, signature] = parts;
      const expected = sign(body);
      const actualBuffer = Buffer.from(signature);
      const expectedBuffer = Buffer.from(expected);
      if (actualBuffer.length !== expectedBuffer.length ||
          !timingSafeEqual(actualBuffer, expectedBuffer)) {
        throw new Error("invalid synthetic signature");
      }
      const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      if (!decoded || decoded.expiresAt <= now()) throw new Error("synthetic state expired");
      return decoded.payload;
    },
  };
}

function nonceSequence(...values) {
  let index = 0;
  return () => {
    if (index >= values.length) throw new Error("test nonce sequence exhausted");
    return values[index++];
  };
}

function managerFor(store, {
  secret = SECRET_A,
  ttlSeconds = 300,
  now = () => Date.now(),
  createNonce = randomUUID,
  codec,
} = {}) {
  return createConfirmationManager({
    store,
    secret,
    ttlSeconds,
    now,
    createNonce,
    codec: codec || syntheticCodec(secret, ttlSeconds, now),
  });
}

function context(overrides = {}) {
  return {
    tool: TOOL,
    input: INPUT,
    principal: PRINCIPAL,
    ...overrides,
  };
}

function onlyRecord(store) {
  const entries = [...store.state.records.entries()];
  assert.equal(entries.length, 1);
  const [key] = entries[0];
  return { key, ...store.peek(key) };
}

async function expectCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code);
    return true;
  });
}

function barrier() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

test("local store exposes null_etag and atomic ETag compare-and-put", async () => {
  const store = createLocalConfirmationStore();
  assert.deepEqual(await store.get("missing"), { value: null, etag: NULL_ETAG });
  const first = { generation: 1 };
  const written = await store.compareAndPut("missing", NULL_ETAG, first);
  assert.equal(written.etag, "etag-1");
  assert.deepEqual(written.value, first);
  first.generation = 99;
  assert.equal(store.peek("missing").value.generation, 1, "store clones JSON values");
  await assert.rejects(
    () => store.compareAndPut("missing", NULL_ETAG, { generation: 2 }),
    error => error instanceof StorePreconditionError && error.status === 412
  );
  await assert.rejects(
    () => store.compareAndPut("missing", "etag-0", { generation: 2 }),
    error => error instanceof StorePreconditionError && error.status === 412
  );
  const second = await store.compareAndPut("missing", "etag-1", { generation: 2 });
  assert.equal(second.etag, "etag-2");
  assert.equal(store.peek("missing").value.generation, 2);
});

test("two managers share a store with the same explicit HMAC key", async () => {
  const store = createLocalConfirmationStore();
  const issuer = managerFor(store, { createNonce: () => NONCE_1 });
  const consumer = managerFor(store, { createNonce: () => NONCE_2 });
  const state = await issuer.begin(context());
  const payload = await consumer.verify(state, PRINCIPAL);
  assert.equal(payload.nonce, NONCE_1);
  assert.equal(await consumer.consumeVerified(payload, context()), true);
  assert.equal(onlyRecord(store).value.status, "consumed");
  await expectCode(() => issuer.verify(state, PRINCIPAL), "invalid_confirmation_state");
});

test("manager is substitutable through only the async store contract", async () => {
  const shared = createLocalConfirmationStore();
  const adapter = () => ({
    get: shared.get.bind(shared),
    compareAndPut: shared.compareAndPut.bind(shared),
  });
  const first = managerFor(adapter(), { createNonce: () => NONCE_1 });
  const second = managerFor(adapter(), { createNonce: () => NONCE_2 });
  const state = await first.begin(context());
  const payload = await second.verify(state, PRINCIPAL);
  assert.equal(await second.consumeVerified(payload, context()), true);
  assert.equal(onlyRecord(shared).value.status, "consumed");
});

test("different HMAC keys and unverified payloads fail closed without writes", async () => {
  const store = createLocalConfirmationStore();
  const issuer = managerFor(store, { secret: SECRET_A, createNonce: () => NONCE_1 });
  const otherKey = managerFor(store, { secret: SECRET_B, createNonce: () => NONCE_2 });
  const state = await issuer.begin(context());
  const payload = await issuer.verify(state, PRINCIPAL);
  await expectCode(() => otherKey.verify(state, PRINCIPAL), "invalid_confirmation_state");
  await expectCode(
    () => otherKey.consumeVerified(payload, context()),
    "confirmation_verification_required"
  );
  assert.equal(onlyRecord(store).value.status, "pending");
});

test("concurrent consumers have exactly one winner and one business spy call", async () => {
  const hooks = {};
  const store = createLocalConfirmationStore({ hooks });
  const first = managerFor(store, { createNonce: () => NONCE_1 });
  const second = managerFor(store, { createNonce: () => NONCE_2 });
  const state = await first.begin(context());
  const payloadFirst = await first.verify(state, PRINCIPAL);
  const payloadSecond = await second.verify(state, PRINCIPAL);

  const gate = barrier();
  let arrivals = 0;
  hooks.beforeCompareAndPut = async () => {
    arrivals += 1;
    if (arrivals === 2) gate.release();
    await gate.promise;
  };
  let businessCalls = 0;
  const consumeAndSpy = async manager => {
    await manager.consumeVerified(
      manager === first ? payloadFirst : payloadSecond,
      context()
    );
    businessCalls += 1;
  };
  const results = await Promise.allSettled([consumeAndSpy(first), consumeAndSpy(second)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const rejected = results.find(result => result.status === "rejected");
  assert.ok(rejected);
  assert.equal(rejected.reason.code, "confirmation_etag_conflict");
  assert.equal(arrivals, 2, "both consumers reached the same ETag barrier");
  assert.equal(businessCalls, 1);
  assert.equal(onlyRecord(store).value.status, "consumed");
});

test("replay and old nonce are rejected after consumption and replacement", async () => {
  const store = createLocalConfirmationStore();
  const manager = managerFor(store, { createNonce: nonceSequence(NONCE_1, NONCE_2) });
  const firstState = await manager.begin(context());
  const firstPayload = await manager.verify(firstState, PRINCIPAL);
  assert.equal(await manager.consumeVerified(firstPayload, context()), true);
  await expectCode(() => manager.consumeVerified(firstPayload, context()), "invalid_confirmation_state");
  await expectCode(() => manager.verify(firstState, PRINCIPAL), "invalid_confirmation_state");

  const replacementStore = createLocalConfirmationStore();
  const replacement = managerFor(replacementStore, { createNonce: nonceSequence(NONCE_1, NONCE_2) });
  const oldState = await replacement.begin(context());
  const newState = await replacement.begin(context());
  await expectCode(() => replacement.verify(oldState, PRINCIPAL), "invalid_confirmation_state");
  const newPayload = await replacement.verify(newState, PRINCIPAL);
  assert.equal(newPayload.nonce, NONCE_2);
  assert.equal(await replacement.consumeVerified(newPayload, context()), true);
});

test("modified arguments and identity are rejected before consumption", async () => {
  const store = createLocalConfirmationStore();
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  await expectCode(
    () => manager.consumeVerified(payload, context({ input: { ...INPUT, content: "changed" } })),
    "confirmation_operation_mismatch"
  );
  assert.equal(onlyRecord(store).value.status, "pending");
  await expectCode(
    () => manager.consumeVerified(payload, context({ tool: "ugo_accept_job" })),
    "confirmation_operation_mismatch"
  );
  assert.equal(onlyRecord(store).value.status, "pending");
  await expectCode(
    () => manager.consumeVerified(payload, context({ principal: OTHER_PRINCIPAL })),
    "invalid_confirmation_state"
  );
  assert.equal(onlyRecord(store).value.status, "pending");
  assert.equal(await manager.consumeVerified(payload, context()), true);
});

test("expiration rejects consumption without renewal or mutation", async () => {
  let clock = 1_000;
  const now = () => clock;
  const store = createLocalConfirmationStore();
  const manager = managerFor(store, { ttlSeconds: 1, now, createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  clock = 2_000;
  await expectCode(() => manager.consumeVerified(payload, context()), "confirmation_expired");
  await expectCode(() => manager.verify(state, PRINCIPAL), "invalid_confirmation_state");
  assert.equal(onlyRecord(store).value.status, "pending");
  assert.equal(onlyRecord(store).value.expiresAt, 2_000);
});

test("stale ETag produces 412 and no business callback", async () => {
  let competingWrite = false;
  const store = createLocalConfirmationStore();
  const originalPut = store.compareAndPut;
  store.compareAndPut = async (key, expectedEtag, value) => {
    if (competingWrite) {
      competingWrite = false;
      const current = store.peek(key);
      const competing = {
        ...current.value,
        createdAt: current.value.createdAt + 1,
        expiresAt: current.value.expiresAt + 1,
      };
      await originalPut(key, current.etag, competing);
    }
    return originalPut(key, expectedEtag, value);
  };
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  competingWrite = true;
  let businessCalls = 0;
  await expectCode(
    () => manager.consumeVerified(payload, context()).then(() => { businessCalls += 1; }),
    "confirmation_etag_conflict"
  );
  assert.equal(businessCalls, 0);
  assert.equal(onlyRecord(store).value.status, "pending");
});

test("timeout after consumption is ambiguous and repeated confirmation cannot retry", async () => {
  let failAfterWrite = false;
  let writeAttempts = 0;
  const store = createLocalConfirmationStore({
    hooks: {
      async afterCompareAndPut() {
        if (failAfterWrite) throw new StoreTimeoutError("synthetic lost response");
      },
    },
  });
  const originalPut = store.compareAndPut;
  store.compareAndPut = async (...args) => {
    writeAttempts += 1;
    return originalPut(...args);
  };
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  const attemptsBeforeConsume = writeAttempts;
  failAfterWrite = true;
  let businessCalls = 0;
  await expectCode(
    () => manager.consumeVerified(payload, context()).then(() => { businessCalls += 1; }),
    "confirmation_consumption_ambiguous"
  );
  assert.equal(writeAttempts, attemptsBeforeConsume + 1);
  assert.equal(businessCalls, 0);
  assert.equal(onlyRecord(store).value.status, "consumed");
  const reconciled = await manager.reconcile(payload, context());
  assert.equal(reconciled.status, "consumed");
  assert.equal(reconciled.mutationState, "not_started");
  await expectCode(
    () => manager.consumeVerified(payload, context()),
    "confirmation_reconciliation_required"
  );
  await expectCode(() => manager.verify(state, PRINCIPAL), "confirmation_reconciliation_required");
  assert.equal(writeAttempts, attemptsBeforeConsume + 1, "no second consumption PUT");
  assert.equal(businessCalls, 0);
});

test("timeout before consumption cannot be retried blindly", async () => {
  let failBeforeWrite = false;
  let writeAttempts = 0;
  const store = createLocalConfirmationStore({
    hooks: {
      async beforeCompareAndPut() {
        if (failBeforeWrite) throw new StoreTimeoutError("synthetic timeout before write");
      },
    },
  });
  const originalPut = store.compareAndPut;
  store.compareAndPut = async (...args) => {
    writeAttempts += 1;
    return originalPut(...args);
  };
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  const attemptsBeforeConsume = writeAttempts;
  failBeforeWrite = true;
  await expectCode(
    () => manager.consumeVerified(payload, context()),
    "confirmation_consumption_ambiguous"
  );
  assert.equal(onlyRecord(store).value.status, "pending");
  await expectCode(
    () => manager.consumeVerified(payload, context()),
    "confirmation_reconciliation_required"
  );
  assert.equal(writeAttempts, attemptsBeforeConsume + 1);
});

test("ambiguity is shared by managers using the same store object", async () => {
  const hooks = {};
  const store = createLocalConfirmationStore({ hooks });
  const first = managerFor(store, { createNonce: () => NONCE_1 });
  const second = managerFor(store, { createNonce: () => NONCE_2 });
  const state = await first.begin(context());
  const payloadFirst = await first.verify(state, PRINCIPAL);
  const payloadSecond = await second.verify(state, PRINCIPAL);
  let attempts = 0;
  let failFirst = true;
  hooks.beforeCompareAndPut = async () => {
    attempts += 1;
    if (failFirst) {
      failFirst = false;
      throw new StoreTimeoutError("synthetic ambiguous first manager");
    }
  };
  await expectCode(
    () => first.consumeVerified(payloadFirst, context()),
    "confirmation_consumption_ambiguous"
  );
  await expectCode(
    () => second.consumeVerified(payloadSecond, context()),
    "confirmation_reconciliation_required"
  );
  await expectCode(() => second.verify(state, PRINCIPAL), "confirmation_reconciliation_required");
  await expectCode(() => second.begin(context()), "confirmation_reconciliation_required");
  assert.equal(attempts, 1, "the second manager did not issue another PUT");
  assert.equal(onlyRecord(store).value.status, "pending");
});

test("explicit unknown reconciliation does not authorize a retry", async () => {
  let failAfterWrite = false;
  const store = createLocalConfirmationStore({
    hooks: {
      async afterCompareAndPut() {
        if (failAfterWrite) throw new StoreTimeoutError("synthetic ambiguous write");
      },
    },
  });
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  failAfterWrite = true;
  await expectCode(
    () => manager.consumeVerified(payload, context()),
    "confirmation_consumption_ambiguous"
  );
  failAfterWrite = false;
  const unknown = await manager.markUnknown(payload, context(), { expectedState: "not_started" });
  assert.equal(unknown.mutationState, "unknown");
  const view = await manager.reconcile(payload, context());
  assert.equal(view.mutationState, "unknown");
  await expectCode(
    () => manager.consumeVerified(payload, context()),
    "confirmation_reconciliation_required"
  );
});

test("store unavailability denies verification without a local fallback", async () => {
  let unavailable = false;
  const store = createLocalConfirmationStore({
    hooks: {
      async beforeGet() {
        if (unavailable) throw new StoreUnavailableError("synthetic unavailable");
      },
    },
  });
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  unavailable = true;
  await expectCode(() => manager.verify(state, PRINCIPAL), "confirmation_store_unavailable");
  assert.equal(onlyRecord(store).value.status, "pending");
});

test("failure after consumption before mutation leaves consumed/not_started", async () => {
  const store = createLocalConfirmationStore();
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  assert.equal(await manager.consumeVerified(payload, context()), true);
  let businessCalls = 0;
  const businessMutation = async () => { businessCalls += 1; };
  const stopBeforeMutation = async callback => {
    // The callback is intentionally not invoked in this simulated crash.
    assert.equal(typeof callback, "function");
    throw new Error("simulated stop before mutation");
  };
  await assert.rejects(
    () => stopBeforeMutation(businessMutation),
    /simulated stop before mutation/
  );
  assert.equal(businessCalls, 0);
  const view = await manager.reconcile(payload, context());
  assert.equal(view.status, "consumed");
  assert.equal(view.mutationState, "not_started");
  await expectCode(() => manager.consumeVerified(payload, context()), "invalid_confirmation_state");
  assert.equal(businessCalls, 0);
});

test("claim/complete and not-requested transitions are metadata only", async () => {
  const store = createLocalConfirmationStore();
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  await manager.consumeVerified(payload, context());
  const claimed = await manager.claimMutation(payload, context());
  assert.equal(claimed.mutationState, "in_flight");
  const completed = await manager.completeMutation(payload, context(), "succeeded");
  assert.equal(completed.mutationState, "succeeded");
  await expectCode(
    () => manager.completeMutation(payload, context(), "failed"),
    "confirmation_reconciliation_required"
  );
  await expectCode(() => manager.begin(context()), "confirmation_reconciliation_required");

  const declinedStore = createLocalConfirmationStore();
  const declinedManager = managerFor(declinedStore, { createNonce: () => NONCE_2 });
  const declinedState = await declinedManager.begin(context());
  const declinedPayload = await declinedManager.verify(declinedState, PRINCIPAL);
  await declinedManager.consumeVerified(declinedPayload, context());
  const notRequested = await declinedManager.markNotRequested(declinedPayload, context());
  assert.equal(notRequested.mutationState, "not_requested");
});

test("identical consumed CAS retries preserve ETag and revision counter", async () => {
  const store = createLocalConfirmationStore();
  const consumed = {
    status: "consumed",
    consumedAt: 10,
    mutation: { state: "in_flight", updatedAt: 11 },
  };
  const first = await store.compareAndPut("consumed", NULL_ETAG, consumed);
  const repeated = await store.compareAndPut("consumed", first.etag, { ...consumed });
  assert.equal(repeated.etag, first.etag);
  assert.equal(store.state.etagCounter, 1);
  assert.equal(store.peek("consumed").etag, first.etag);
});

test("reconcile rejects a decoded payload that never passed manager verify", async () => {
  const store = createLocalConfirmationStore();
  const codec = syntheticCodec(SECRET_A, 300, Date.now);
  const manager = managerFor(store, { codec, createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const decodedWithoutVerify = await codec.verify(state);
  await expectCode(
    () => manager.reconcile(decodedWithoutVerify, context()),
    "confirmation_verification_required"
  );
  assert.equal(onlyRecord(store).value.status, "pending");
});

test("store mode requires an explicit secret and persists no raw identity", async () => {
  const store = createLocalConfirmationStore();
  assert.throws(
    () => createStoreConfirmationManager({ store, codec: syntheticCodec(SECRET_A, 300, Date.now) }),
    error => error.code === "confirmation_secret_required"
  );
  const manager = managerFor(store, { createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const serializedStore = JSON.stringify([...store.state.records.entries()]);
  for (const forbidden of [PRINCIPAL.token, PRINCIPAL.clientId, PRINCIPAL.userId, PRINCIPAL.sessionId]) {
    assert.equal(serializedStore.includes(forbidden), false);
    assert.equal(state.includes(forbidden), false);
  }
});
