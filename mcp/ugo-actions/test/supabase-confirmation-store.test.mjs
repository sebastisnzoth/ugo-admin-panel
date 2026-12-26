import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequestStateCodec } from "@modelcontextprotocol/server";
import {
  createStoreConfirmationManager,
} from "../src/confirmation.js";
import {
  NULL_ETAG,
  StorePreconditionError,
} from "../src/confirmationStore.js";
import { createLocalConfirmationStore } from "../src/localConfirmationStore.js";
import { createSupabaseConfirmationStore } from "../src/supabaseConfirmationStore.js";

// Synthetic unit-test values only. No real credentials or project data are used.
const PROJECT_REF = "tmossnqfwfwjrtzwcbmm";
const SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
const CONFIG = {
  supabaseUrl: SUPABASE_URL,
  publishableKey: "synthetic-publishable-key",
  expectedProjectRef: PROJECT_REF,
};
const USER_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const CLIENT_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_USER_ID = "44444444-4444-4444-8444-444444444444";
const PRINCIPAL = {
  kind: "http",
  token: "synthetic-user-token",
  userId: USER_ID,
  sessionId: SESSION_ID,
  clientId: CLIENT_ID,
};
const PRINCIPAL_TAG = "a".repeat(43);
const OPERATION_KEY = "b".repeat(43);
const WRITE_PROOF = "w".repeat(43);
const ETAG = "v1:00000000-0000-4000-8000-000000000001";
const RECORD = {
  operationKey: OPERATION_KEY,
  principalTag: PRINCIPAL_TAG,
  status: "pending",
};
const CONTEXT = { principal: PRINCIPAL, principalTag: PRINCIPAL_TAG, writeProof: WRITE_PROOF };
const OTHER_PRINCIPAL = {
  ...PRINCIPAL,
  token: "synthetic-other-user-token",
  userId: OTHER_USER_ID,
  sessionId: "55555555-5555-4555-8555-555555555555",
  clientId: "66666666-6666-4666-8666-666666666666",
};
const OTHER_CONTEXT = { principal: OTHER_PRINCIPAL, principalTag: "c".repeat(43) };

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function adapterWith(fetchImpl, options = {}) {
  return createSupabaseConfirmationStore({
    config: CONFIG,
    fetchImpl,
    requestTimeoutMs: 100,
    ...options,
  });
}

function syntheticRpcBackend(calls) {
  const records = new Map();
  const writeProofs = new Map();
  let revision = 0;
  return async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url: String(url), options, body });
    const key = body.p_operation_key;
    const current = records.get(key);
    const snapshot = current
      ? { value: current.value, etag: current.etag }
      : { value: null, etag: NULL_ETAG };
    if (String(url).endsWith("/ugo_mcp_confirmation_get_v1")) {
      return jsonResponse({ ok: true, ...snapshot });
    }
    if (typeof body.p_write_proof !== "string" || !body.p_write_proof) {
      return jsonResponse({ message: "synthetic missing write proof" }, 400);
    }
    if (current && writeProofs.get(key) !== body.p_write_proof) {
      return jsonResponse({ message: "synthetic write proof mismatch" }, 403);
    }
    if (body.p_expected_etag !== snapshot.etag) {
      return jsonResponse({
        ok: false,
        reason: "precondition_failed",
        current: snapshot,
      });
    }
    if (current && JSON.stringify(current.value) === JSON.stringify(body.p_value)) {
      return jsonResponse({ ok: true, value: current.value, etag: current.etag });
    }
    revision += 1;
    const etag = `v1:00000000-0000-4000-8000-${String(revision).padStart(12, "0")}`;
    writeProofs.set(key, body.p_write_proof);
    records.set(key, { value: body.p_value, etag });
    return jsonResponse({ ok: true, value: body.p_value, etag });
  };
}

async function expectCode(promise, code, predicate = () => true) {
  await assert.rejects(promise, error => {
    assert.equal(error.code, code);
    assert.ok(predicate(error));
    return true;
  });
}

test("Supabase adapter sends only the verified TEST RPC destination and auth context", async () => {
  const calls = [];
  const store = adapterWith(async (url, options) => {
    calls.push({ url: String(url), options });
    return jsonResponse({ ok: true, value: null, etag: NULL_ETAG });
  });
  assert.deepEqual(await store.get(OPERATION_KEY, CONTEXT), {
    value: null,
    etag: NULL_ETAG,
  });
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url, `${SUPABASE_URL}/rest/v1/rpc/ugo_mcp_confirmation_get_v1`);
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.apikey, CONFIG.publishableKey);
  assert.equal(options.headers.authorization, `Bearer ${PRINCIPAL.token}`);
  const body = JSON.parse(options.body);
  assert.equal(body.p_operation_key, OPERATION_KEY);
  assert.equal(body.p_principal_tag, PRINCIPAL_TAG);
  assert.equal(body.p_user_id, USER_ID);
  assert.equal(body.p_session_id, SESSION_ID);
  assert.equal(body.p_client_id, CLIENT_ID);
  assert.equal(options.body.includes(PRINCIPAL.token), false);
});

test("Supabase adapter does not reuse a principal token across requests", async () => {
  const calls = [];
  const store = adapterWith(async (url, options) => {
    calls.push({ url: String(url), options });
    return jsonResponse({ ok: true, value: null, etag: NULL_ETAG });
  });
  await store.get(OPERATION_KEY, CONTEXT);
  await store.get("d".repeat(43), OTHER_CONTEXT);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers.authorization, `Bearer ${PRINCIPAL.token}`);
  assert.equal(calls[1].options.headers.authorization, `Bearer ${OTHER_PRINCIPAL.token}`);
  assert.notEqual(calls[0].options.headers.authorization, calls[1].options.headers.authorization);
  assert.equal(JSON.parse(calls[0].options.body).p_user_id, USER_ID);
  assert.equal(JSON.parse(calls[1].options.body).p_user_id, OTHER_USER_ID);
});

test("Supabase adapter maps successful CAS and structured conflicts without retries", async () => {
  const bodies = [];
  const responses = [
    { ok: true, value: RECORD, etag: ETAG },
    {
      ok: false,
      reason: "precondition_failed",
      current: { value: RECORD, etag: ETAG },
    },
  ];
  const store = adapterWith(async (url, options) => {
    assert.equal(String(url), `${SUPABASE_URL}/rest/v1/rpc/ugo_mcp_confirmation_compare_and_put_v1`);
    bodies.push(JSON.parse(options.body));
    return jsonResponse(responses.shift());
  });
  assert.deepEqual(
    await store.compareAndPut(OPERATION_KEY, NULL_ETAG, RECORD, CONTEXT),
    { value: RECORD, etag: ETAG }
  );
  await assert.rejects(
    () => store.compareAndPut(OPERATION_KEY, NULL_ETAG, RECORD, CONTEXT),
    error => error instanceof StorePreconditionError && error.current.etag === ETAG
  );
  assert.equal(bodies.length, 2, "the adapter never retries a conflict");
  assert.equal(bodies[0].p_expected_etag, NULL_ETAG);
  assert.deepEqual(bodies[0].p_value, RECORD);
  assert.equal(JSON.stringify(bodies).includes(PRINCIPAL.token), false);
});

test("Supabase adapter fails closed for missing identity, wrong destination and privileged keys", async () => {
  let calls = 0;
  const store = adapterWith(async () => {
    calls += 1;
    return jsonResponse({ ok: true, value: null, etag: NULL_ETAG });
  });
  await expectCode(
    () => store.get(OPERATION_KEY, { principal: { ...PRINCIPAL, sessionId: "" }, principalTag: PRINCIPAL_TAG }),
    "confirmation_principal_required"
  );
  await expectCode(
    () => store.get(OPERATION_KEY),
    "confirmation_principal_required"
  );
  assert.equal(calls, 0);
  assert.throws(
    () => createSupabaseConfirmationStore({
      config: {
        ...CONFIG,
        supabaseUrl: "https://trfsjuseqjxlhrxuvdsm.supabase.co",
      },
      fetchImpl: async () => jsonResponse({}),
    }),
    error => error.code === "wrong_project"
  );
  assert.throws(
    () => createSupabaseConfirmationStore({
      config: { ...CONFIG, publishableKey: "service_role" },
      fetchImpl: async () => jsonResponse({}),
    }),
    /non-privileged/
  );
});

test("Supabase adapter marks failed writes ambiguous and rejects malformed snapshots", async () => {
  const unavailable = adapterWith(async () => jsonResponse({ message: "synthetic" }, 503));
  await expectCode(
    () => unavailable.compareAndPut(OPERATION_KEY, NULL_ETAG, RECORD, CONTEXT),
    "store_unavailable",
    error => error.ambiguous === true
  );
  await expectCode(
    () => unavailable.get(OPERATION_KEY, CONTEXT),
    "store_unavailable",
    error => error.ambiguous === false
  );

  const malformed = adapterWith(async () => jsonResponse({ ok: true, value: RECORD, etag: "bad" }));
  await expectCode(
    () => malformed.get(OPERATION_KEY, CONTEXT),
    "store_unavailable",
    error => error.ambiguous === false
  );

  const offline = adapterWith(async () => { throw new Error("synthetic offline"); });
  await expectCode(
    () => offline.compareAndPut(OPERATION_KEY, NULL_ETAG, RECORD, CONTEXT),
    "store_unavailable",
    error => error.ambiguous === true
  );
});

test("Supabase adapter converts abort into a timeout error", async () => {
  const store = createSupabaseConfirmationStore({
    config: CONFIG,
    requestTimeoutMs: 5,
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  });
  await expectCode(() => store.get(OPERATION_KEY, CONTEXT), "store_timeout");
});

test("manager passes principal context only to opt-in stores through reads and CAS writes", async () => {
  const local = createLocalConfirmationStore();
  const contexts = [];
  const store = {
    requiresPrincipalContext: true,
    async get(key, context) {
      contexts.push({ method: "get", context });
      return local.get(key);
    },
    async compareAndPut(key, expectedEtag, value, context) {
      contexts.push({ method: "compareAndPut", context });
      return local.compareAndPut(key, expectedEtag, value);
    },
  };
  const secret = Buffer.alloc(32, 0x51);
  const nonce = "00000000-0000-4000-8000-000000000051";
  const codec = {
    async mint(payload) { return JSON.stringify(payload); },
    async verify(state) { return JSON.parse(state); },
  };
  const manager = createStoreConfirmationManager({
    store,
    secret,
    codec,
    createNonce: () => nonce,
  });
  const tool = "ugo_send_service_message";
  const input = { serviceId: "service-1", content: "synthetic" };
  const state = await manager.begin({ tool, input, principal: PRINCIPAL });
  const payload = await manager.verify(state, PRINCIPAL);
  const context = { tool, input, principal: PRINCIPAL };
  assert.equal(await manager.consumeVerified(payload, context), true);
  await manager.claimMutation(payload, context);
  await manager.completeMutation(payload, context, "succeeded");
  await manager.reconcile(payload, context);
  assert.ok(contexts.length >= 8);
  for (const entry of contexts) {
    assert.equal(entry.context.principal, PRINCIPAL);
    assert.equal(entry.context.principalTag, payload.principal);
  }

  // Legacy stores do not opt in and must not receive raw principal material.
  const legacyContexts = [];
  const legacyLocal = createLocalConfirmationStore();
  const legacyStore = {
    async get(key, storeContext) {
      legacyContexts.push(storeContext);
      return legacyLocal.get(key);
    },
    async compareAndPut(key, expectedEtag, value, storeContext) {
      legacyContexts.push(storeContext);
      return legacyLocal.compareAndPut(key, expectedEtag, value);
    },
  };
  const legacyManager = createStoreConfirmationManager({
    store: legacyStore,
    secret,
    codec,
    createNonce: () => "00000000-0000-4000-8000-000000000052",
  });
  await legacyManager.begin({ tool, input, principal: PRINCIPAL });
  assert.ok(legacyContexts.length >= 2);
  assert.ok(legacyContexts.every(storeContext => storeContext === undefined));

  const persisted = JSON.stringify([...local.state.records.values()]);
  assert.equal(persisted.includes(PRINCIPAL.token), false);
  assert.equal(persisted.includes(USER_ID), false);
  assert.equal(persisted.includes(SESSION_ID), false);
  assert.equal(persisted.includes(CLIENT_ID), false);
});

test("two isolated manager/store instances compose through the Supabase contract (unit fake only)", async () => {
  const calls = [];
  const fetchImpl = syntheticRpcBackend(calls);
  const secret = Buffer.alloc(32, 0x62);
  const makeManager = nonce => createStoreConfirmationManager({
    store: createSupabaseConfirmationStore({ config: CONFIG, fetchImpl }),
    secret,
    codec: createRequestStateCodec({ key: secret, ttlSeconds: 300 }),
    createNonce: () => nonce,
  });
  const first = makeManager("00000000-0000-4000-8000-000000000061");
  const second = makeManager("00000000-0000-4000-8000-000000000062");
  const tool = "ugo_send_service_message";
  const input = { serviceId: "service-1", content: "synthetic" };
  const firstContext = { tool, input, principal: PRINCIPAL };
  const secondContext = { tool, input, principal: OTHER_PRINCIPAL };
  const firstState = await first.begin(firstContext);
  const secondState = await second.begin(secondContext);

  // The second instance verifies and consumes the first instance's state using
  // the first principal context; no process-local pending map is shared.
  const firstPayload = await second.verify(firstState, PRINCIPAL);
  assert.equal(await second.consumeVerified(firstPayload, firstContext), true);
  await expectCode(() => first.verify(firstState, PRINCIPAL), "invalid_confirmation_state");

  // The reverse direction uses a different user/session/client and operation.
  const secondPayload = await first.verify(secondState, OTHER_PRINCIPAL);
  assert.equal(await first.consumeVerified(secondPayload, secondContext), true);
  assert.ok(calls.length >= 8);
  for (const call of calls) {
    const expectedToken = call.body.p_user_id === USER_ID
      ? PRINCIPAL.token
      : OTHER_PRINCIPAL.token;
    assert.equal(call.options.headers.authorization, `Bearer ${expectedToken}`);
    assert.equal(
      call.options.body.includes(PRINCIPAL.token) || call.options.body.includes(OTHER_PRINCIPAL.token),
      false
    );
  }
});

test("two independent managers sharing the RPC contract have one concurrent consumer", async () => {
  const calls = [];
  const fetchImpl = syntheticRpcBackend(calls);
  const secret = Buffer.alloc(32, 0x63);
  const makeManager = nonce => createStoreConfirmationManager({
    store: createSupabaseConfirmationStore({ config: CONFIG, fetchImpl }),
    secret,
    codec: createRequestStateCodec({ key: secret, ttlSeconds: 300 }),
    createNonce: () => nonce,
  });
  const first = makeManager("00000000-0000-4000-8000-000000000071");
  const second = makeManager("00000000-0000-4000-8000-000000000072");
  const tool = "ugo_send_service_message";
  const input = { serviceId: "service-1", content: "synthetic" };
  const confirmationContext = { tool, input, principal: PRINCIPAL };
  const state = await first.begin(confirmationContext);
  const [firstPayload, secondPayload] = await Promise.all([
    first.verify(state, PRINCIPAL),
    second.verify(state, PRINCIPAL),
  ]);
  const results = await Promise.allSettled([
    first.consumeVerified(firstPayload, confirmationContext),
    second.consumeVerified(secondPayload, confirmationContext),
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const rejected = results.find(result => result.status === "rejected");
  assert.equal(rejected.reason.code, "confirmation_etag_conflict");
  const view = await first.reconcile(firstPayload, confirmationContext);
  assert.equal(view.status, "consumed");
  await expectCode(
    () => first.consumeVerified(firstPayload, confirmationContext),
    "invalid_confirmation_state"
  );
});

test("manager write proof survives a pending nonce replacement", async () => {
  const calls = [];
  const fetchImpl = syntheticRpcBackend(calls);
  const secret = Buffer.alloc(32, 0x64);
  const nonces = [
    "00000000-0000-4000-8000-000000000081",
    "00000000-0000-4000-8000-000000000082",
  ];
  let index = 0;
  const manager = createStoreConfirmationManager({
    store: createSupabaseConfirmationStore({ config: CONFIG, fetchImpl }),
    secret,
    codec: createRequestStateCodec({ key: secret, ttlSeconds: 300 }),
    createNonce: () => nonces[index++],
  });
  const tool = "ugo_send_service_message";
  const input = { serviceId: "service-1", content: "synthetic" };
  const confirmationContext = { tool, input, principal: PRINCIPAL };
  await manager.begin(confirmationContext);
  const replacementState = await manager.begin(confirmationContext);
  const payload = await manager.verify(replacementState, PRINCIPAL);
  assert.equal(payload.nonce, nonces[1]);
  assert.equal(await manager.consumeVerified(payload, confirmationContext), true);
});

test("supabase RPC contract preserves ETag on an identical consumed retry", async () => {
  const calls = [];
  const store = adapterWith(syntheticRpcBackend(calls));
  const pending = await store.compareAndPut(OPERATION_KEY, NULL_ETAG, RECORD, CONTEXT);
  const consumed = {
    ...RECORD,
    status: "consumed",
    consumedAt: 10,
    mutation: { ...RECORD.mutation, state: "in_flight", updatedAt: 11 },
  };
  const written = await store.compareAndPut(OPERATION_KEY, pending.etag, consumed, CONTEXT);
  const repeated = await store.compareAndPut(OPERATION_KEY, written.etag.toUpperCase(), consumed, CONTEXT);
  assert.equal(repeated.etag, written.etag);
});

test("Supabase adapter canonicalizes ETag case and sends the manager write proof", async () => {
  const calls = [];
  const upper = "V1:ABCDEF12-3456-4ABC-8DEF-0123456789AB";
  const lower = upper.toLowerCase();
  const store = adapterWith(async (url, options) => {
    calls.push({ url: String(url), options, body: JSON.parse(options.body) });
    return jsonResponse({ ok: true, value: RECORD, etag: upper });
  });
  const snapshot = await store.get(OPERATION_KEY, CONTEXT);
  assert.equal(snapshot.etag, lower);
  const written = await store.compareAndPut(OPERATION_KEY, upper, RECORD, CONTEXT);
  assert.equal(written.etag, lower);
  assert.equal(calls[1].body.p_expected_etag, lower);
  assert.equal(calls[1].body.p_write_proof, WRITE_PROOF);
  assert.equal(JSON.stringify(calls.map(call => call.body)).includes(PRINCIPAL.token), false);
});

test("Supabase adapter rejects invalid ETags and missing write proof before network I/O", async () => {
  let calls = 0;
  const store = adapterWith(async () => {
    calls += 1;
    return jsonResponse({ ok: true, value: RECORD, etag: ETAG });
  });
  for (const invalid of ["v1:not-a-uuid", "NULL_ETAG", "", null, 42]) {
    await assert.rejects(
      () => store.compareAndPut(OPERATION_KEY, invalid, RECORD, CONTEXT),
      TypeError
    );
  }
  await assert.rejects(
    () => store.compareAndPut(OPERATION_KEY, NULL_ETAG, RECORD, { ...CONTEXT, writeProof: "" }),
    /writeProof/
  );
  assert.equal(calls, 0);
});

test("SQL proposal is strictly additive and uses dedicated v1 objects", () => {
  const sql = readFileSync(
    new URL("../proposals/supabase-confirmation-store-v1.sql", import.meta.url),
    "utf8"
  );
  assert.match(sql, /^begin;/m);
  assert.match(sql, /^commit;$/m);
  assert.match(sql, /create schema ugo_mcp_confirmations_v1;/);
  assert.match(sql, /create table ugo_mcp_confirmations_v1\.records \(/);
  assert.match(sql, /create function public\.ugo_mcp_confirmation_get_v1\(/);
  assert.match(sql, /create function public\.ugo_mcp_confirmation_compare_and_put_v1\(/);
  assert.match(sql, /create policy ugo_mcp_confirmations_v1_owner_isolation/);
  assert.match(sql, /UGO_MCP_SCHEMA_COLLISION/);
  assert.match(sql, /UGO_MCP_TABLE_COLLISION/);
  assert.match(sql, /UGO_MCP_FUNCTION_COLLISION/);
  assert.match(sql, /UGO_MCP_POLICY_COLLISION/);
  assert.match(sql, /UGO_MCP_CONFIRMATIONS_V1_ENTREGA_I/);
  assert.doesNotMatch(sql, /create\s+or\s+replace\s+function/i);
  assert.doesNotMatch(sql, /if\s+not\s+exists/i);
  assert.doesNotMatch(sql, /\bdrop\b/i);
  const alteredTables = [...sql.matchAll(/^alter\s+table\s+([^\s]+)/gim)].map(match => match[1]);
  assert.deepEqual(alteredTables, ["ugo_mcp_confirmations_v1.records"]);
  assert.match(sql, /alter table ugo_mcp_confirmations_v1\.records enable row level security/);
  assert.match(sql, /revoke all on schema ugo_mcp_confirmations_v1 from public, anon, authenticated, service_role;/);
  assert.match(sql, /revoke all on ugo_mcp_confirmations_v1\.records from public, anon, authenticated, service_role;/);
  assert.doesNotMatch(sql, /grant\s+(all|select|insert|update|delete)\s+on\s+ugo_mcp_confirmations_v1\.records/i);
  assert.doesNotMatch(sql, /private\.push_runtime_config|ugo_support_private\.config|public\.servicios|public\.mensajes/);
});

test("SQL proposal enforces identity, ACL, expiration, CAS and replay controls", () => {
  const sql = readFileSync(
    new URL("../proposals/supabase-confirmation-store-v1.sql", import.meta.url),
    "utf8"
  );
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = pg_catalog/);
  assert.match(sql, /auth\.role\(\)/);
  assert.match(sql, /auth\.uid\(\)/);
  assert.match(sql, /auth\.jwt\(\)/);
  assert.equal((sql.match(/UGO_MCP_IDENTITY_CLAIMS_REQUIRED/g) || []).length, 2);
  assert.match(sql, /v_row\.owner_id is distinct from v_uid/);
  assert.match(sql, /v_row\.session_id is distinct from v_session/);
  assert.match(sql, /v_row\.client_id is distinct from v_client/);
  assert.match(sql, /v_row\.principal_tag is distinct from p_principal_tag/);
  assert.match(sql, /UGO_MCP_OWNER_MISMATCH/);
  assert.match(sql, /UGO_MCP_CONFIRMATION_EXPIRED/);
  assert.match(sql, /clock_timestamp\(\)/);
  assert.match(sql, /pg_catalog\.pg_advisory_xact_lock/);
  assert.match(sql, /gen_random_uuid\(\)/);
  assert.match(sql, /write_proof text not null/);
  assert.match(sql, /UGO_MCP_INVALID_WRITE_PROOF/);
  assert.match(sql, /v_row\.write_proof is distinct from p_write_proof/);
  assert.match(sql, /v_expected_etag := coalesce\(p_expected_etag, ''\)/);
  assert.match(sql, /if v_expected_etag <> 'null_etag' then/);
  assert.match(sql, /v_expected_etag := lower\(v_expected_etag\)/);
  assert.match(sql, /if p_value = v_row\.payload then/);
  assert.match(sql, /UGO_MCP_INVALID_CREATION/);
  assert.match(sql, /UGO_MCP_INVALID_CONSUMED_TRANSITION/);
  assert.match(sql, /UGO_MCP_INVALID_MUTATION_TRANSITION/);
  assert.ok(sql.includes(`revoke all on function public.ugo_mcp_confirmation_get_v1(text, text, uuid, uuid, uuid)\n  from public, anon, authenticated, service_role;`));
  assert.ok(sql.includes(`revoke all on function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb, text)\n  from public, anon, authenticated, service_role;`));
  assert.ok(sql.includes(`grant execute on function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb, text)\n  to authenticated;`));
  assert.doesNotMatch(sql, /grant\s+execute[^;]*\bto\s+(anon|service_role|public)\b/i);
  assert.doesNotMatch(sql, /grant\s+(all|select|insert|update|delete)[^;]*service_role/i);
  assert.doesNotMatch(sql, /private\.push_runtime_config|ugo_support_private\.config|public\.servicios|public\.mensajes/);
});

test("Rollback proposals are guarded and limited to new v1 objects", () => {
  const revokeOnly = readFileSync(
    new URL("../proposals/supabase-confirmation-store-v1-rollback-revoke.sql", import.meta.url),
    "utf8"
  );
  const full = readFileSync(
    new URL("../proposals/supabase-confirmation-store-v1-rollback.sql", import.meta.url),
    "utf8"
  );
  for (const sql of [revokeOnly, full]) {
    assert.match(sql, /UGO_MCP_ROLLBACK_NOT_OWNED/);
    assert.match(sql, /UGO_MCP_CONFIRMATIONS_V1_ENTREGA_I/);
    assert.doesNotMatch(sql, /if\s+not\s+exists/i);
    assert.doesNotMatch(sql, /private\.push_runtime_config|ugo_support_private\.config|public\.servicios|public\.mensajes/);
    assert.doesNotMatch(sql, /^\s*drop\b[^;]*\bcascade\b/gim);
  }
  assert.doesNotMatch(revokeOnly, /^\s*drop\s+(table|schema|function|policy)\b/gim);
  assert.match(revokeOnly, /revoke all on function public\.ugo_mcp_confirmation_get_v1/);
  assert.match(full, /UGO_MCP_ROLLBACK_TABLE_MISSING/);
  assert.match(full, /drop function public\.ugo_mcp_confirmation_get_v1/);
  assert.match(full, /drop table ugo_mcp_confirmations_v1\.records/);
  assert.match(full, /drop schema ugo_mcp_confirmations_v1;/);
});
