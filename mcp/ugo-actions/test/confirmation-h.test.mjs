import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  createConfirmationManager,
  createStoreConfirmationManager,
} from "../src/confirmation.js";
import { StoreTimeoutError } from "../src/confirmationStore.js";
import { createLocalConfirmationStore } from "../src/localConfirmationStore.js";
import { createUgoActionsServer } from "../src/server.js";
import { handleUgoMcpRequest } from "../src/http.js";
import { createRequestStateCodec } from "@modelcontextprotocol/server";

// All keys, principals and backend responses below are synthetic H fixtures.
const SECRET_A = Buffer.alloc(32, 0x11);
const PRINCIPAL = {
  kind: "http",
  token: "user-token",
  clientId: "synthetic-client",
  userId: "synthetic-user",
  sessionId: "synthetic-session",
};
const TOOL = "ugo_send_service_message";
const INPUT = { serviceId: "service-1", content: "synthetic" };
const NONCE_1 = "00000000-0000-4000-8000-000000000001";
const NONCE_2 = "00000000-0000-4000-8000-000000000002";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROVIDER_ID = "22222222-2222-4222-8222-222222222222";
const SERVICE_ID = "33333333-3333-4333-8333-333333333333";
const MESSAGE_ID = "55555555-5555-4555-8555-555555555555";
const CLIENT_ID = "66666666-6666-4666-8666-666666666666";
const SESSION_ID = "77777777-7777-4777-8777-777777777777";
const ENV = {
  UGO_MCP_SUPABASE_URL: "https://tmossnqfwfwjrtzwcbmm.supabase.co",
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: "test-key",
  UGO_MCP_USER_ACCESS_TOKEN: "user-token",
  UGO_MCP_EXPECTED_PROJECT_REF: "tmossnqfwfwjrtzwcbmm",
};
const HTTP_ENV = {
  ...ENV,
  UGO_MCP_RESOURCE_URL: "https://ugo.test/api/mcp",
  UGO_MCP_ALLOWED_HOSTS: "ugo.test",
};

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
    if (index >= values.length) throw new Error("nonce sequence exhausted");
    return values[index++];
  };
}

function storeManager({ store, now = () => Date.now(), createNonce = randomUUID }) {
  return createStoreConfirmationManager({
    store,
    secret: SECRET_A,
    now,
    createNonce,
    codec: syntheticCodec(SECRET_A, 300, now),
  });
}

function context(overrides = {}) {
  return { tool: TOOL, input: INPUT, principal: PRINCIPAL, ...overrides };
}

async function expectCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code);
    return true;
  });
}

function errorWithCode(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

// A complete synthetic manager used to exercise the real server wrapper. It
// models metadata transitions only; it is not a business idempotency adapter.
function createFlowManager(overrides = {}) {
  const calls = [];
  const record = { status: "pending", mutation: "not_started" };
  const view = () => ({ status: record.status, mutationState: record.mutation });
  const manager = {
    async begin() {
      calls.push("begin");
      return "synthetic-state";
    },
    async verify() {
      calls.push("verify");
      return { nonce: NONCE_1 };
    },
    async consumeVerified() {
      calls.push("consume");
      const nextError = overrides.consumeErrors?.shift();
      if (nextError) throw nextError;
      if (record.status !== "pending") throw errorWithCode("invalid_confirmation_state");
      record.status = "consumed";
      return true;
    },
    async claimMutation() {
      calls.push("claim");
      if (overrides.claimError) throw overrides.claimError;
      if (record.status !== "consumed" || record.mutation !== "not_started") {
        throw errorWithCode("confirmation_reconciliation_required");
      }
      record.mutation = "in_flight";
      return view();
    },
    async completeMutation(payload, mutationContext, result) {
      calls.push("complete");
      if (overrides.completeError) throw overrides.completeError;
      if (record.mutation !== "in_flight") {
        throw errorWithCode("confirmation_reconciliation_required");
      }
      record.mutation = result;
      return view();
    },
    async markNotRequested() {
      calls.push("not_requested");
      if (record.mutation !== "not_started") {
        throw errorWithCode("confirmation_reconciliation_required");
      }
      record.mutation = "not_requested";
      return view();
    },
    async markUnknown(payload, mutationContext, { expectedState } = {}) {
      calls.push("unknown");
      if (overrides.unknownError) throw overrides.unknownError;
      if (record.mutation !== expectedState) {
        throw errorWithCode("confirmation_reconciliation_required");
      }
      record.mutation = "unknown";
      return view();
    },
    async reconcile() {
      calls.push("reconcile");
      return view();
    },
  };
  return { manager, calls, record };
}

function toolInput(overrides = {}) {
  return {
    userId: USER_ID,
    role: "client",
    serviceId: SERVICE_ID,
    content: "Mensaje sintético TEST",
    clientMessageId: "h-message-1",
    ...overrides,
  };
}

function acceptedContext(payload = { nonce: NONCE_1 }) {
  return {
    mcpReq: {
      inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
      requestState: () => payload,
    },
  };
}

function createServer(manager, fetchImpl) {
  return createUgoActionsServer({
    env: ENV,
    fetchImpl,
    allowWrites: true,
    confirmationManager: manager,
    principal: PRINCIPAL,
  });
}

function callMutation(server, mcpContext = acceptedContext(), overrides = {}) {
  return server._registeredTools.ugo_send_service_message.handler(
    toolInput(overrides),
    mcpContext
  );
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function responsePayload(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    const data = text.split(/\r?\n/).find(line => line.startsWith("data: "));
    assert.ok(data, `missing MCP data frame: ${text}`);
    return JSON.parse(data.slice(6));
  }
}

// Spy for the real sendServiceMessage callback. No request leaves this process.
function businessFetch(postMode = "success") {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const target = new URL(String(url));
    const method = options.method || "GET";
    calls.push({ target: String(url), method });
    if (target.pathname === "/auth/v1/user") return jsonResponse({ id: USER_ID });
    if (target.pathname === "/rest/v1/usuarios") {
      return jsonResponse([{ id: USER_ID, tipo: "cliente", activo: true }]);
    }
    if (target.pathname === "/rest/v1/servicios") {
      return jsonResponse([{
        id: SERVICE_ID,
        numero: 42,
        cliente_id: USER_ID,
        proveedor_id: PROVIDER_ID,
        estado: "asignado",
      }]);
    }
    if (target.pathname === "/rest/v1/mensajes" && method === "GET") return jsonResponse([]);
    if (target.pathname === "/rest/v1/mensajes" && method === "POST") {
      if (postMode === "lost") throw new Error("synthetic lost mutation response");
      if (postMode === "invalid") return jsonResponse([{ id: MESSAGE_ID }]);
      return jsonResponse([{
        id: MESSAGE_ID,
        servicio_id: SERVICE_ID,
        emisor_id: USER_ID,
        emisor_rol: "cliente",
        contenido: "Mensaje sintético TEST",
        created_at: "2026-12-18T12:00:00.000Z",
        leido_at: null,
      }]);
    }
    return jsonResponse({ message: "unexpected synthetic request" }, 404);
  };
  return {
    calls,
    fetchImpl,
    posts: () => calls.filter(call => call.method === "POST").length,
  };
}

function httpRequest(name, args) {
  return new Request("https://ugo.test/api/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer token",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
}

function httpAuth() {
  return {
    token: "token",
    clientId: CLIENT_ID,
    scopes: ["profile"],
    expiresAt: 9999999999,
    extra: { userId: USER_ID, sessionId: SESSION_ID },
  };
}

test("H legacy rejects overlapping begin calls and permits one consumption", async () => {
  const manager = createConfirmationManager();
  try {
    const results = await Promise.allSettled([
      manager.begin(context()),
      manager.begin(context()),
    ]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    const rejected = results.find(result => result.status === "rejected");
    assert.match(rejected.reason.message, /confirmation_begin_conflict/);
    const state = results.find(result => result.status === "fulfilled").value;
    const payload = await manager.verify(state, PRINCIPAL);
    assert.equal(manager.consumeVerified(payload, context()), true);
    assert.throws(
      () => manager.consumeVerified(payload, context()),
      /invalid_confirmation_state/
    );
  } finally {
    manager.close();
  }
});

test("H legacy requires the payload to have passed its own verify hook", async () => {
  const manager = createConfirmationManager({ secret: SECRET_A });
  try {
    const state = await manager.begin(context());
    const codec = createRequestStateCodec({ key: SECRET_A, ttlSeconds: 300 });
    const unverified = await codec.verify(state);
    assert.throws(
      () => manager.consumeVerified(unverified, context()),
      /confirmation_verification_required/
    );
    const payload = await manager.verify(state, PRINCIPAL);
    assert.equal(manager.consumeVerified(payload, context()), true);
  } finally {
    manager.close();
  }
});

test("H store operation ambiguity also blocks an older pending nonce", async () => {
  const hooks = {};
  const store = createLocalConfirmationStore({ hooks });
  const manager = storeManager({
    store,
    now: () => 1_000,
    createNonce: nonceSequence(NONCE_1, NONCE_2),
  });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  hooks.beforeCompareAndPut = async () => {
    throw new StoreTimeoutError("synthetic H replacement timeout");
  };
  await expectCode(() => manager.begin(context()), "confirmation_write_ambiguous");
  delete hooks.beforeCompareAndPut;
  await expectCode(() => manager.verify(state, PRINCIPAL), "confirmation_reconciliation_required");
  await expectCode(
    () => manager.consumeVerified(payload, context()),
    "confirmation_reconciliation_required"
  );
});

test("H store ETag conflict is not mislabeled as an ambiguous write", async () => {
  const store = createLocalConfirmationStore();
  const originalPut = store.compareAndPut;
  let compete = false;
  store.compareAndPut = async (key, expectedEtag, value) => {
    if (compete) {
      compete = false;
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
  const manager = storeManager({ store, createNonce: () => NONCE_1 });
  const state = await manager.begin(context());
  const payload = await manager.verify(state, PRINCIPAL);
  compete = true;
  await expectCode(
    () => manager.consumeVerified(payload, context()),
    "confirmation_etag_conflict"
  );
  // A definite 412 did not write and did not poison the operation cache.
  await manager.verify(state, PRINCIPAL);
});

test("H incomplete store manager fails before consume or business callback", async () => {
  const flow = createFlowManager();
  delete flow.manager.reconcile;
  const business = businessFetch();
  const server = createServer(flow.manager, business.fetchImpl);
  try {
    const result = await callMutation(server);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /confirmation_reconciliation_required/);
    assert.equal(flow.calls.includes("consume"), false);
    assert.equal(business.calls.length, 0);
  } finally {
    await server.close();
  }
});

test("H MCP mutation without a manager fails closed", async () => {
  const business = businessFetch();
  const server = createUgoActionsServer({
    env: ENV,
    fetchImpl: business.fetchImpl,
    allowWrites: true,
  });
  try {
    const result = await callMutation(server, { mcpReq: {} });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /confirmation_manager_required/);
    assert.equal(business.calls.length, 0);
  } finally {
    await server.close();
  }
});

test("H legacy manager cannot authorize a server mutation", async () => {
  const manager = createConfirmationManager();
  const business = businessFetch();
  const server = createServer(manager, business.fetchImpl);
  try {
    const result = await callMutation(server, { mcpReq: {} });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /confirmation_reconciliation_required/);
    assert.equal(business.calls.length, 0);
  } finally {
    await server.close();
    manager.close();
  }
});

test("H claim failure prevents callback and replay does not repeat it", async () => {
  const flow = createFlowManager({
    claimError: errorWithCode("confirmation_mutation_ambiguous"),
  });
  const business = businessFetch();
  const server = createServer(flow.manager, business.fetchImpl);
  try {
    const first = await callMutation(server);
    assert.equal(first.isError, true);
    assert.match(first.content[0].text, /confirmation_reconciliation_required/);
    assert.equal(business.posts(), 0);
    const callsAfterFirst = business.calls.length;
    const replay = await callMutation(server);
    assert.equal(replay.isError, true);
    assert.equal(business.posts(), 0);
    assert.equal(business.calls.length, callsAfterFirst);
    assert.equal(flow.calls.filter(call => call === "claim").length, 1);
  } finally {
    await server.close();
  }
});

test("H ambiguous callback after POST spy becomes unknown and cannot replay", async () => {
  const flow = createFlowManager();
  const business = businessFetch("lost");
  const server = createServer(flow.manager, business.fetchImpl);
  try {
    const first = await callMutation(server);
    assert.equal(first.isError, true);
    assert.match(first.content[0].text, /confirmation_reconciliation_required/);
    assert.equal(business.posts(), 1);
    assert.equal(flow.record.mutation, "unknown");
    const callsAfterFirst = business.calls.length;
    const replay = await callMutation(server);
    assert.equal(replay.isError, true);
    assert.equal(business.posts(), 1);
    assert.equal(business.calls.length, callsAfterFirst);
  } finally {
    await server.close();
  }
});

test("H complete failure after callback prevents a second business callback", async () => {
  const flow = createFlowManager({
    completeError: errorWithCode("confirmation_mutation_ambiguous"),
  });
  const business = businessFetch();
  const server = createServer(flow.manager, business.fetchImpl);
  try {
    const first = await callMutation(server);
    assert.equal(first.isError, true);
    assert.match(first.content[0].text, /confirmation_reconciliation_required/);
    assert.equal(business.posts(), 1);
    assert.equal(flow.record.mutation, "unknown");
    const callsAfterFirst = business.calls.length;
    const replay = await callMutation(server);
    assert.equal(replay.isError, true);
    assert.equal(business.posts(), 1);
    assert.equal(business.calls.length, callsAfterFirst);
  } finally {
    await server.close();
  }
});

test("H ambiguous consume timeout blocks callback and unknown retry", async () => {
  const flow = createFlowManager({
    consumeErrors: [
      errorWithCode("confirmation_consumption_ambiguous"),
      errorWithCode("confirmation_reconciliation_required"),
    ],
  });
  const business = businessFetch();
  const server = createServer(flow.manager, business.fetchImpl);
  try {
    const first = await callMutation(server);
    assert.equal(first.isError, true);
    assert.match(first.content[0].text, /confirmation_consumption_ambiguous/);
    const replay = await callMutation(server);
    assert.equal(replay.isError, true);
    assert.match(replay.content[0].text, /confirmation_reconciliation_required/);
    assert.equal(business.posts(), 0);
    assert.equal(flow.calls.includes("claim"), false);
  } finally {
    await server.close();
  }
});

test("H successful callback runs once and replay is rejected", async () => {
  const flow = createFlowManager();
  const business = businessFetch();
  const server = createServer(flow.manager, business.fetchImpl);
  try {
    const first = await callMutation(server);
    assert.equal(first.isError, undefined);
    assert.equal(business.posts(), 1);
    assert.equal(flow.record.mutation, "succeeded");
    const replay = await callMutation(server);
    assert.equal(replay.isError, true);
    assert.equal(business.posts(), 1);
  } finally {
    await server.close();
  }
});

test("H store manager drives claim callback complete and rejects replay", async () => {
  const store = createLocalConfirmationStore();
  const manager = storeManager({ store });
  const business = businessFetch();
  const server = createServer(manager, business.fetchImpl);
  const input = toolInput();
  const confirmationContext = { tool: TOOL, input, principal: PRINCIPAL };
  try {
    const state = await manager.begin(confirmationContext);
    const payload = await manager.verify(state, PRINCIPAL);
    const first = await callMutation(server, acceptedContext(payload));
    assert.equal(first.isError, undefined);
    assert.equal(business.posts(), 1);
    const view = await manager.reconcile(payload, confirmationContext);
    assert.equal(view.mutationState, "succeeded");
    const replay = await callMutation(server, acceptedContext(payload));
    assert.equal(replay.isError, true);
    assert.equal(business.posts(), 1);
  } finally {
    await server.close();
    manager.close();
  }
});

test("H HTTP mutation without an injected manager fails before backend calls", async () => {
  const business = businessFetch();
  const response = await handleUgoMcpRequest(
    httpRequest("ugo_send_service_message", toolInput()),
    {
      env: {
        ...HTTP_ENV,
        UGO_MCP_ALLOW_WRITES: "true",
        UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID,
      },
      fetchImpl: business.fetchImpl,
      verifyToken: async () => httpAuth(),
    }
  );
  const payload = await responsePayload(response);
  assert.equal(payload.result.isError, true);
  assert.match(payload.result.content[0].text, /confirmation_manager_required/);
  assert.equal(business.calls.length, 0);
});

test("H HTTP read-only tool remains available without a confirmation manager", async () => {
  const response = await handleUgoMcpRequest(
    httpRequest("ugo_ping", {}),
    { env: HTTP_ENV, verifyToken: async () => httpAuth() }
  );
  const payload = await responsePayload(response);
  assert.equal(payload.result.isError, undefined);
  assert.match(payload.result.content[0].text, /UGO Actions MCP OK/);
});
