import {
  UgoMcpError,
  backendFetch,
  assertUuid,
  fetchJson,
  loadRuntimeConfig,
  requestHeaders,
} from "./currentJob.js";
import {
  authorizeActor,
  readOwnedService,
  validateServiceReadInput,
} from "./serviceReads.js";

export const MATCHING_TEST_PROJECT_REF = "tmossnqfwfwjrtzwcbmm";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_INPUT_FIELDS = new Set([
  "userId",
  "role",
  "serviceId",
  "latitude",
  "longitude",
  "providerId",
]);
const MATCHING_ADVANCED_STATES = new Set([
  "ofrecido",
  "asignado",
  "en_camino",
  "llegado",
  "en_progreso",
  "esperando_aprobacion",
  "completado",
]);

function rejectUnknownFields(input) {
  for (const field of Object.keys(input)) {
    if (!ALLOWED_INPUT_FIELDS.has(field)) {
      throw new UgoMcpError("invalid_input", `Campo no permitido: ${field}`, 400);
    }
  }
}

function optionalCoordinate(value, field, min, max) {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new UgoMcpError("invalid_input", `${field} debe estar entre ${min} y ${max}`, 400);
  }
  return value;
}

export function validateMatchingInput(input = {}) {
  rejectUnknownFields(input);
  const parsed = validateServiceReadInput(input);
  if (parsed.role !== "client") {
    throw new UgoMcpError(
      "invalid_input",
      "ugo_start_matching requiere role=client",
      400
    );
  }
  const latitude = optionalCoordinate(input.latitude, "latitude", -90, 90);
  const longitude = optionalCoordinate(input.longitude, "longitude", -180, 180);
  if ((latitude == null) !== (longitude == null)) {
    throw new UgoMcpError(
      "invalid_input",
      "latitude y longitude deben informarse juntos",
      400
    );
  }
  return {
    ...parsed,
    latitude,
    longitude,
    providerId: input.providerId == null ? null : assertUuid(input.providerId, "providerId"),
  };
}

function assertTestProject(config) {
  if (config.projectRef !== MATCHING_TEST_PROJECT_REF) {
    throw new UgoMcpError(
      "backend_contract_not_ready",
      `ugo_start_matching está bloqueado para ${config.projectRef}: sólo TEST está autorizado`,
      409
    );
  }
}

async function postRpc(fetchImpl, url, config, body) {
  let response;
  try {
    response = await backendFetch(fetchImpl, url, config, {
      method: "POST",
      headers: {
        ...requestHeaders(config),
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new UgoMcpError("backend_unavailable", "No se pudo contactar Supabase", 503);
  }

  const status = Number(response?.status) || 502;
  let payload = null;
  try {
    const raw = await response.text();
    if (raw.trim()) payload = JSON.parse(raw);
  } catch {
    if (response?.ok) {
      throw new UgoMcpError(
        "backend_invalid_response",
        "Supabase devolvió una respuesta RPC inválida",
        502
      );
    }
  }

  if (!response?.ok) {
    throw new UgoMcpError(
      status === 401 || status === 403 ? "authentication_failed" : "backend_rejected",
      `Supabase respondió HTTP ${status}`,
      status
    );
  }
  return payload;
}

async function readMatchingService(parsed, config, fetchImpl) {
  const service = await readOwnedService(
    parsed,
    config,
    fetchImpl,
    "id,numero,cliente_id,proveedor_id,estado,ubicacion_cliente,matching_expires_at"
  );
  if (service && (service.id !== parsed.serviceId || service.cliente_id !== parsed.userId)) {
    throw new UgoMcpError(
      "service_scope_mismatch",
      "El servicio recibido no coincide con el cliente y serviceId autorizado",
      502
    );
  }
  return service;
}

function serviceView(row) {
  return {
    id: row?.id ?? null,
    numero: row?.numero ?? null,
    estado: row?.estado ?? null,
    proveedor_id: row?.proveedor_id ?? null,
    matching_expires_at: row?.matching_expires_at ?? null,
  };
}

function backendUuid(value, field) {
  if (value == null) return null;
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new UgoMcpError(
      "backend_invalid_response",
      `El RPC devolvió ${field} inválido`,
      502
    );
  }
  return value;
}

function sanitizeOffers(value, parsed) {
  if (value == null) return [];
  const rows = Array.isArray(value) ? value : [value];
  return rows.filter((row) => row != null).map((row) => {
    if (typeof row !== "object") {
      throw new UgoMcpError(
        "backend_invalid_response",
        "El RPC de matching devolvió una fila inválida",
        502
      );
    }
    if (row.servicio_id != null && row.servicio_id !== parsed.serviceId) {
      throw new UgoMcpError(
        "matching_scope_mismatch",
        "El matching recibido pertenece a otro serviceId",
        502
      );
    }
    const offerId = backendUuid(row.oferta_id, "oferta_id");
    const providerId = backendUuid(row.proveedor_id, "proveedor_id");
    if (!offerId || !providerId) {
      throw new UgoMcpError(
        "backend_invalid_response",
        "El RPC de matching no devolvió oferta y proveedor válidos",
        502
      );
    }
    if (parsed.providerId && providerId !== parsed.providerId) {
      throw new UgoMcpError(
        "matching_scope_mismatch",
        "El matching recibido pertenece a otro proveedor",
        502
      );
    }
    return {
      offer_id: offerId,
      provider_id: providerId,
      distance_km: typeof row.distancia_km === "number" ? row.distancia_km : null,
      offered_price: typeof row.tarifa_ofrecida === "number" ? row.tarifa_ofrecida : null,
      ranking: typeof row.ranking === "number" ? row.ranking : null,
    };
  });
}

async function assertOffersScope(offers, parsed, config, fetchImpl) {
  if (!offers.length) return;
  const ids = offers.map((offer) => offer.offer_id);
  const params = new URLSearchParams({
    select: "id,servicio_id,proveedor_id",
    id: `in.(${ids.join(",")})`,
    limit: String(offers.length),
  });
  const rows = await fetchJson(
    fetchImpl,
    `${config.supabaseUrl}/rest/v1/ofertas_servicio?${params.toString()}`,
    config
  );
  if (!Array.isArray(rows) || rows.length !== offers.length) {
    throw new UgoMcpError(
      "matching_scope_mismatch",
      "No se pudieron confirmar todas las ofertas para este serviceId",
      502
    );
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const offer of offers) {
    const row = byId.get(offer.offer_id);
    if (
      !row ||
      row.servicio_id !== parsed.serviceId ||
      row.proveedor_id !== offer.provider_id
    ) {
      throw new UgoMcpError(
        "matching_scope_mismatch",
        "Una oferta recibida no pertenece al serviceId y proveedor autorizados",
        502
      );
    }
  }
}

async function readPendingOffers(parsed, config, fetchImpl) {
  const params = new URLSearchParams({
    select: "id,servicio_id,proveedor_id,distancia_km,tarifa_ofrecida,ranking",
    servicio_id: `eq.${parsed.serviceId}`,
    estado: "eq.pendiente",
    order: "ranking.asc",
    limit: "50",
  });
  const rows = await fetchJson(
    fetchImpl,
    `${config.supabaseUrl}/rest/v1/ofertas_servicio?${params.toString()}`,
    config
  );
  if (!Array.isArray(rows)) {
    throw new UgoMcpError(
      "backend_invalid_response",
      "Supabase devolvió una respuesta inválida para las ofertas pendientes",
      502
    );
  }
  return rows.map((row) => ({
    oferta_id: row.id,
    servicio_id: row.servicio_id,
    proveedor_id: row.proveedor_id,
    distancia_km: row.distancia_km,
    tarifa_ofrecida: row.tarifa_ofrecida,
    ranking: row.ranking,
  }));
}

async function matchingResult(
  parsed,
  config,
  fetchImpl,
  response,
  { reconciled = false, locationPersisted = false } = {}
) {
  const service = await readMatchingService(parsed, config, fetchImpl);
  if (!service) {
    return {
      status: "not_found_or_unauthorized",
      role: "client",
      user_id: parsed.userId,
      service_id: parsed.serviceId,
      service: null,
      offers: [],
    };
  }
  if (parsed.providerId && service.proveedor_id && service.proveedor_id !== parsed.providerId) {
    throw new UgoMcpError(
      "matching_scope_mismatch",
      "El servicio persistido pertenece a otro proveedor",
      502
    );
  }
  let offers = sanitizeOffers(response, parsed);
  if (service.estado === "ofrecido" && !service.proveedor_id && offers.length === 0) {
    offers = sanitizeOffers(await readPendingOffers(parsed, config, fetchImpl), parsed);
  }
  await assertOffersScope(offers, parsed, config, fetchImpl);
  if (service.estado === "ofrecido" && !service.proveedor_id && offers.length === 0) {
    throw new UgoMcpError(
      "backend_invalid_response",
      "El servicio figura ofrecido pero no hay ofertas pendientes confirmadas",
      502
    );
  }
  if (offers.length && !MATCHING_ADVANCED_STATES.has(String(service.estado ?? ""))) {
    throw new UgoMcpError(
      "backend_invalid_response",
      "El RPC devolvió ofertas pero el servicio no avanzó al matching",
      502
    );
  }
  const status = service.proveedor_id
    ? "matched"
    : service.estado === "ofrecido"
      ? "offering"
      : "pending";
  return {
    status,
    role: "client",
    user_id: parsed.userId,
    service_id: parsed.serviceId,
    service: serviceView(service),
    offers,
    idempotent: reconciled,
    reconciled,
    location_persisted: locationPersisted,
  };
}

export async function startMatching(
  input,
  { env = process.env, fetchImpl = globalThis.fetch } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new UgoMcpError("runtime_error", "fetch no está disponible", 500);
  }
  const parsed = validateMatchingInput(input);
  // Check the target before authorizeActor performs any network request.
  assertTestProject(loadRuntimeConfig(env));
  const { parsed: authorizedActor, config, denied } = await authorizeActor(parsed, {
    env,
    fetchImpl,
  });
  // authorizeActor validates the common service fields; retain the optional
  // matching fields after that validation instead of dropping them.
  const actor = {
    ...authorizedActor,
    latitude: parsed.latitude,
    longitude: parsed.longitude,
    providerId: parsed.providerId,
  };
  if (denied) {
    return {
      status: "rejected",
      code: "unauthorized",
      service_id: parsed.serviceId,
      state: null,
    };
  }

  let service = await readMatchingService(actor, config, fetchImpl);
  if (!service) {
    return {
      status: "not_found_or_unauthorized",
      role: "client",
      user_id: actor.userId,
      service_id: actor.serviceId,
      service: null,
      offers: [],
    };
  }

  let locationPersisted = false;
  if (service.ubicacion_cliente == null) {
    if (actor.latitude == null || actor.longitude == null) {
      throw new UgoMcpError(
        "location_required",
        "Falta una ubicación válida; informa latitude y longitude del Cliente",
        400
      );
    }
    await postRpc(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/rpc/guardar_ubicacion_servicio_cliente`,
      config,
      {
        p_servicio_id: actor.serviceId,
        p_lat: actor.latitude,
        p_lng: actor.longitude,
      }
    );
    locationPersisted = true;
    service = await readMatchingService(actor, config, fetchImpl);
    if (!service?.ubicacion_cliente) {
      throw new UgoMcpError(
        "backend_invalid_response",
        "Supabase no confirmó la ubicación del servicio",
        502
      );
    }
  }

  const directed = Boolean(actor.providerId);
  const rpc = directed ? "iniciar_matching_dirigido" : "iniciar_matching";
  const body = directed
    ? { p_servicio_id: actor.serviceId, p_proveedor_id: actor.providerId }
    : { p_servicio_id: actor.serviceId };
  let response;
  try {
    response = await postRpc(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/rpc/${rpc}`,
      config,
      body
    );
  } catch (error) {
    // A lost RPC response can still have committed offers/assignment. Only a
    // persisted advanced state is reconciled as success; otherwise preserve
    // the original error.
    const persisted = await readMatchingService(actor, config, fetchImpl);
    if (persisted?.proveedor_id) {
      return matchingResult(actor, config, fetchImpl, null, {
        reconciled: true,
        locationPersisted,
      });
    }
    if (persisted?.estado === "ofrecido") {
      const pending = await readPendingOffers(actor, config, fetchImpl);
      if (pending.length) {
        return matchingResult(actor, config, fetchImpl, pending, {
          reconciled: true,
          locationPersisted,
        });
      }
    }
    throw error;
  }

  return matchingResult(actor, config, fetchImpl, response, { locationPersisted });
}
