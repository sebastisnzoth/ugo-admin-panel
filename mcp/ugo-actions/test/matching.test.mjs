import test from "node:test";
import assert from "node:assert/strict";
import { startMatching, validateMatchingInput } from "../src/matching.js";

const CLIENT_ID = "11111111-1111-4111-8111-111111111111";
const PROVIDER_ID = "22222222-2222-4222-8222-222222222222";
const SERVICE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SERVICE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OFFER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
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
    serviceId: SERVICE_ID,
    ...overrides,
  };
}

function service(overrides = {}) {
  return {
    id: SERVICE_ID,
    numero: 10,
    cliente_id: CLIENT_ID,
    proveedor_id: null,
    estado: "buscando",
    ubicacion_cliente: { type: "Point", coordinates: [-49.1, -27.6] },
    matching_expires_at: null,
    ...overrides,
  };
}

function makeFetch({
  authId = CLIENT_ID,
  initialService = service(),
  initialOffers = [],
  rpcResponse = [],
} = {}) {
  const state = { service: initialService, offers: initialOffers };
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const parsed = new URL(String(url));
    const method = options.method || "GET";
    if (parsed.pathname === "/auth/v1/user") return response({ id: authId });
    if (parsed.pathname === "/rest/v1/usuarios") {
      return response([{ id: authId, tipo: authId === CLIENT_ID ? "cliente" : "proveedor", activo: true }]);
    }
    if (parsed.pathname === "/rest/v1/servicios" && method === "GET") {
      return response(state.service ? [state.service] : []);
    }
    if (parsed.pathname === "/rest/v1/ofertas_servicio" && method === "GET") {
      return response(state.offers);
    }
    if (parsed.pathname === "/rest/v1/rpc/guardar_ubicacion_servicio_cliente" && method === "POST") {
      state.service = { ...state.service, ubicacion_cliente: { type: "Point", coordinates: [-49.1, -27.6] } };
      return response(null, 204);
    }
    if (parsed.pathname === "/rest/v1/rpc/iniciar_matching" && method === "POST") {
      if (rpcResponse.length > 0) {
        state.service = { ...state.service, estado: "ofrecido" };
        state.offers = rpcResponse.map((row) => ({
          id: row.oferta_id,
          servicio_id: row.servicio_id ?? SERVICE_ID,
          proveedor_id: row.proveedor_id,
        }));
      }
      return response(rpcResponse);
    }
    if (parsed.pathname === "/rest/v1/rpc/iniciar_matching_dirigido" && method === "POST") {
      const body = JSON.parse(options.body);
      state.service = { ...state.service, estado: "ofrecido" };
      state.offers = rpcResponse.map((row) => ({
        id: row.oferta_id,
        servicio_id: SERVICE_ID,
        proveedor_id: body.p_proveedor_id,
      }));
      return response(rpcResponse);
    }
    return response({ message: "not found" }, 404);
  };
  return { fetchImpl, calls, state };
}

test("inicia matching canónico y devuelve sólo campos sanitizados", async () => {
  const { fetchImpl, calls } = makeFetch({
    rpcResponse: [{
      oferta_id: OFFER_ID,
      proveedor_id: PROVIDER_ID,
      proveedor_nombre: "no debe exponerse",
      distancia_km: 1.2,
      tarifa_ofrecida: 50,
      ranking: 1,
    }],
  });
  const result = await startMatching(input(), { env: ENV, fetchImpl });
  assert.equal(result.status, "offering");
  assert.equal(result.offers[0].offer_id, OFFER_ID);
  assert.equal("proveedor_nombre" in result.offers[0], false);
  const rpc = calls.find((call) => call.url.endsWith("/rpc/iniciar_matching"));
  assert.deepEqual(JSON.parse(rpc.options.body), { p_servicio_id: SERVICE_ID });
});

test("guarda coordenadas con el RPC canónico cuando la ubicación falta", async () => {
  const { fetchImpl, calls } = makeFetch({
    initialService: service({ ubicacion_cliente: null }),
  });
  const result = await startMatching(
    input({ latitude: -27.6, longitude: -49.1 }),
    { env: ENV, fetchImpl }
  );
  assert.equal(result.status, "pending");
  assert.equal(result.location_persisted, true);
  const location = calls.find((call) => call.url.endsWith("/rpc/guardar_ubicacion_servicio_cliente"));
  assert.deepEqual(JSON.parse(location.options.body), {
    p_servicio_id: SERVICE_ID,
    p_lat: -27.6,
    p_lng: -49.1,
  });
});

test("exige ubicación antes de iniciar matching y rechaza campos arbitrarios", async () => {
  const { fetchImpl, calls } = makeFetch({
    initialService: service({ ubicacion_cliente: null }),
  });
  await assert.rejects(
    () => startMatching(input(), { env: ENV, fetchImpl }),
    (error) => error?.code === "location_required"
  );
  assert.equal(calls.some((call) => call.url.includes("/rpc/iniciar_matching")), false);
  assert.throws(
    () => validateMatchingInput(input({ estado: "asignado" })),
    (error) => error?.code === "invalid_input"
  );
});

test("usa matching dirigido sólo con providerId explícito y valida scope", async () => {
  const { fetchImpl, calls } = makeFetch({
    rpcResponse: [{ oferta_id: OFFER_ID, proveedor_id: PROVIDER_ID }],
  });
  const result = await startMatching(input({ providerId: PROVIDER_ID }), { env: ENV, fetchImpl });
  assert.equal(result.status, "offering");
  const rpc = calls.find((call) => call.url.endsWith("/rpc/iniciar_matching_dirigido"));
  assert.deepEqual(JSON.parse(rpc.options.body), {
    p_servicio_id: SERVICE_ID,
    p_proveedor_id: PROVIDER_ID,
  });
});

test("rechaza una respuesta de matching para otro serviceId", async () => {
  const { fetchImpl } = makeFetch({
    rpcResponse: [{
      oferta_id: OFFER_ID,
      servicio_id: OTHER_SERVICE_ID,
      proveedor_id: PROVIDER_ID,
    }],
  });
  await assert.rejects(
    () => startMatching(input(), { env: ENV, fetchImpl }),
    (error) => error?.code === "matching_scope_mismatch"
  );
});

test("reutiliza ofertas persistentes al repetir matching ya ofrecido", async () => {
  const pending = {
    id: OFFER_ID,
    servicio_id: SERVICE_ID,
    proveedor_id: PROVIDER_ID,
    distancia_km: 1.2,
    tarifa_ofrecida: 50,
    ranking: 1,
  };
  const { fetchImpl } = makeFetch({
    initialService: service({ estado: "ofrecido" }),
    initialOffers: [pending],
  });
  const result = await startMatching(input(), { env: ENV, fetchImpl });
  assert.equal(result.status, "offering");
  assert.equal(result.offers[0].offer_id, OFFER_ID);
});

test("reconcilia un RPC perdido sólo con ofertas persistentes confirmadas", async () => {
  const base = makeFetch({ initialService: service({ estado: "ofrecido" }) });
  const pending = {
    id: OFFER_ID,
    servicio_id: SERVICE_ID,
    proveedor_id: PROVIDER_ID,
    distancia_km: 1.2,
    tarifa_ofrecida: 50,
    ranking: 1,
  };
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === "/rest/v1/rpc/iniciar_matching") {
      return response({ message: "lost response" }, 503);
    }
    if (parsed.pathname === "/rest/v1/ofertas_servicio") return response([pending]);
    return base.fetchImpl(url, options);
  };
  const result = await startMatching(input(), { env: ENV, fetchImpl });
  assert.equal(result.status, "offering");
  assert.equal(result.reconciled, true);
  assert.equal(result.offers[0].offer_id, OFFER_ID);
});

test("no afirma offering si el RPC falló y no hay ofertas pendientes", async () => {
  const base = makeFetch({ initialService: service({ estado: "ofrecido" }) });
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === "/rest/v1/rpc/iniciar_matching") {
      return response({ message: "lost response" }, 503);
    }
    if (parsed.pathname === "/rest/v1/ofertas_servicio") return response([]);
    return base.fetchImpl(url, options);
  };
  await assert.rejects(
    () => startMatching(input(), { env: ENV, fetchImpl }),
    (error) => error?.code === "backend_rejected"
  );
});

test("no ejecuta matching con rol/identidad inválida ni en proyecto no TEST", async () => {
  const unauthorized = makeFetch({ authId: PROVIDER_ID });
  const result = await startMatching(input(), { env: ENV, fetchImpl: unauthorized.fetchImpl });
  assert.equal(result.status, "rejected");
  assert.equal(unauthorized.calls.some((call) => call.url.includes("/rpc/iniciar_matching")), false);

  let calls = 0;
  const fetchImpl = async () => { calls += 1; return response({}); };
  const prodEnv = {
    ...ENV,
    UGO_MCP_SUPABASE_URL: "https://trfsjuseqjxlhrxuvdsm.supabase.co",
    UGO_MCP_EXPECTED_PROJECT_REF: "trfsjuseqjxlhrxuvdsm",
  };
  await assert.rejects(
    () => startMatching(input(), { env: prodEnv, fetchImpl }),
    (error) => error?.code === "test_target_required"
  );
  assert.equal(calls, 0);
});
