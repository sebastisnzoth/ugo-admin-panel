import test from "node:test";
import assert from "node:assert/strict";
import {
  createServiceRequest,
  validateServiceRequestInput,
} from "../src/serviceRequests.js";

const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const PROVIDER_ID = "22222222-2222-4222-8222-222222222222";
const CATEGORY_ID = "33333333-3333-4333-8333-333333333333";
const REQUEST_ID = "44444444-4444-4444-8444-444444444444";
const SERVICE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TEST_REF = "tmossnqfwfwjrtzwcbmm";
const ENV = {
  UGO_MCP_SUPABASE_URL: `https://${TEST_REF}.supabase.co`,
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: "publishable-test-key",
  UGO_MCP_USER_ACCESS_TOKEN: "user-session-token",
  UGO_MCP_EXPECTED_PROJECT_REF: TEST_REF,
};

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
    async text() { return body == null ? "" : JSON.stringify(body); },
  };
}

function input(overrides = {}) {
  return {
    userId: CLIENT_ID,
    role: "client",
    categoryId: CATEGORY_ID,
    requestId: REQUEST_ID,
    description: "Limpieza de casa",
    address: "Dirección sintética TEST",
    ...overrides,
  };
}

function service(overrides = {}) {
  return {
    id: SERVICE_ID,
    numero: 10,
    estado: "buscando",
    cliente_id: CLIENT_ID,
    proveedor_id: null,
    metadata: { request_draft_id: REQUEST_ID, source: "mcp", demo: false },
    ...overrides,
  };
}

function makeFetch({
  authId = CLIENT_ID,
  existing = null,
  existingRows = null,
  existingAfterInsert = null,
  inserted = null,
} = {}) {
  const calls = [];
  let insertCompleted = false;
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const parsed = new URL(String(url));
    const method = options.method || "GET";
    if (parsed.pathname === "/auth/v1/user") return response({ id: authId });
    if (parsed.pathname === "/rest/v1/usuarios") {
      return response([{ id: authId, tipo: authId === CLIENT_ID ? "cliente" : "proveedor", activo: true }]);
    }
    if (parsed.pathname === "/rest/v1/servicios" && method === "GET") {
      if (existingRows) return response(existingRows);
      const existingRow = existingAfterInsert && insertCompleted ? existingAfterInsert : existing;
      return response(existingRow ? [existingRow] : []);
    }
    if (parsed.pathname === "/rest/v1/servicios" && method === "POST") {
      insertCompleted = true;
      return response(inserted ? [inserted] : []);
    }
    return response({ message: "not found" }, 404);
  };
  return { fetchImpl, calls };
}

test("crea una solicitud propia con campos fijos y requestId idempotente", async () => {
  const inserted = service();
  const { fetchImpl, calls } = makeFetch({ inserted });
  const result = await createServiceRequest(input(), { env: ENV, fetchImpl });
  assert.equal(result.status, "ok");
  assert.equal(result.idempotent, false);
  assert.equal(result.service.id, SERVICE_ID);
  const post = calls.find((call) => (call.options.method || "GET") === "POST");
  const body = JSON.parse(post.options.body);
  assert.equal(body.cliente_id, CLIENT_ID);
  assert.equal(body.estado, "buscando");
  assert.equal(body.metadata.request_draft_id, REQUEST_ID);
  assert.equal(body.metadata.demo, false);
  assert.equal("proveedor_id" in body, false);
  assert.equal("tarifa" in body, false);
  assert.equal("payment_method" in body, false);
});

test("reutiliza el servicio existente para el mismo requestId", async () => {
  const existing = service({ estado: "ofrecido" });
  const { fetchImpl, calls } = makeFetch({ existing });
  const result = await createServiceRequest(input(), { env: ENV, fetchImpl });
  assert.equal(result.idempotent, true);
  assert.equal(result.service.estado, "ofrecido");
  assert.equal(calls.some((call) => (call.options.method || "GET") === "POST"), false);
});

test("no permite crear con otra identidad o con campos de pago/transición", async () => {
  const { fetchImpl, calls } = makeFetch({ authId: PROVIDER_ID });
  const result = await createServiceRequest(input(), { env: ENV, fetchImpl });
  assert.equal(result.status, "unauthorized");
  assert.equal(calls.some((call) => (call.options.method || "GET") === "POST"), false);
  assert.throws(
    () => validateServiceRequestInput(input({ payment_method: "pix" })),
    (error) => error?.code === "invalid_input"
  );
  assert.throws(
    () => validateServiceRequestInput(input({ role: "provider" })),
    (error) => error?.code === "invalid_input"
  );
});

test("rechaza una respuesta de inserción para otro cliente", async () => {
  const { fetchImpl } = makeFetch({
    inserted: service({ cliente_id: PROVIDER_ID }),
  });
  await assert.rejects(
    () => createServiceRequest(input(), { env: ENV, fetchImpl }),
    (error) => error?.code === "service_scope_mismatch"
  );
});

test("rechaza respuestas vacías o incompletas en lugar de inventar una solicitud", async () => {
  for (const inserted of [null, {}, { id: SERVICE_ID }]) {
    const { fetchImpl } = makeFetch({ inserted });
    await assert.rejects(
      () => createServiceRequest(input(), { env: ENV, fetchImpl }),
      (error) => error?.code === "backend_invalid_response"
    );
  }
});

test("reconcilía una respuesta incompleta sólo con una fila propia persistida", async () => {
  const { fetchImpl, calls } = makeFetch({ inserted: {}, existingAfterInsert: service() });
  const result = await createServiceRequest(input(), { env: ENV, fetchImpl });
  assert.equal(result.status, "ok");
  assert.equal(result.idempotent, true);
  assert.equal(result.reconciled, true);
  assert.equal(result.service.id, SERVICE_ID);
  assert.ok(calls.some((call) => (call.options.method || "GET") === "GET" && call.url.includes("request_draft_id")));
});

test("rechaza ambigüedad de requestId sin elegir la primera fila", async () => {
  const { fetchImpl } = makeFetch({
    existingRows: [service(), service({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" })],
  });
  await assert.rejects(
    () => createServiceRequest(input(), { env: ENV, fetchImpl }),
    (error) => error?.code === "backend_invalid_response"
  );
});

test("bloquea cualquier proyecto que no sea TEST antes de hacer requests", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return response({}); };
  const prodEnv = {
    ...ENV,
    UGO_MCP_SUPABASE_URL: "https://trfsjuseqjxlhrxuvdsm.supabase.co",
    UGO_MCP_EXPECTED_PROJECT_REF: "trfsjuseqjxlhrxuvdsm",
  };
  await assert.rejects(
    () => createServiceRequest(input(), { env: prodEnv, fetchImpl }),
    (error) => error?.code === "test_target_required"
  );
  assert.equal(calls, 0);
});
