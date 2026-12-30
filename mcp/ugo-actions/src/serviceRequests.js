import {
  UgoMcpError,
  assertUuid,
  fetchJson,
  loadRuntimeConfig,
  resolveAuthenticatedUser,
  verifyRole,
} from "./currentJob.js";

export const SERVICE_REQUEST_TEST_PROJECT_REF = "tmossnqfwfwjrtzwcbmm";

const ALLOWED_INPUT_FIELDS = new Set([
  "userId",
  "role",
  "categoryId",
  "requestId",
  "description",
  "address",
  "scheduledFor",
  "urgency",
]);

function rejectUnknownFields(input) {
  for (const field of Object.keys(input)) {
    if (!ALLOWED_INPUT_FIELDS.has(field)) {
      throw new UgoMcpError("invalid_input", `Campo no permitido: ${field}`, 400);
    }
  }
}

function requiredText(value, field, maxLength) {
  if (typeof value !== "string" || !value.trim()) {
    throw new UgoMcpError("invalid_input", `${field} es requerido`, 400);
  }
  const text = value.trim();
  if (text.length > maxLength) {
    throw new UgoMcpError("invalid_input", `${field} supera ${maxLength} caracteres`, 400);
  }
  return text;
}

function optionalSchedule(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") {
    throw new UgoMcpError("invalid_input", "scheduledFor debe ser una fecha ISO 8601", 400);
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new UgoMcpError("invalid_input", "scheduledFor debe ser una fecha ISO 8601", 400);
  }
  return date.toISOString();
}

function optionalUrgency(value) {
  if (value == null) return false;
  if (typeof value !== "boolean") {
    throw new UgoMcpError("invalid_input", "urgency debe ser booleano", 400);
  }
  return value;
}

export function validateServiceRequestInput(input = {}) {
  rejectUnknownFields(input);
  const userId = assertUuid(input.userId, "userId");
  if (input.role !== "client") {
    throw new UgoMcpError(
      "invalid_input",
      "ugo_create_service_request requiere role=client",
      400
    );
  }
  return {
    userId,
    role: "client",
    categoryId: assertUuid(input.categoryId, "categoryId"),
    requestId: assertUuid(input.requestId, "requestId"),
    description: requiredText(input.description, "description", 2000),
    address: requiredText(input.address, "address", 500),
    scheduledFor: optionalSchedule(input.scheduledFor),
    urgency: optionalUrgency(input.urgency),
  };
}

function assertTestProject(config) {
  if (config.projectRef !== SERVICE_REQUEST_TEST_PROJECT_REF) {
    throw new UgoMcpError(
      "backend_contract_not_ready",
      `ugo_create_service_request está bloqueado para ${config.projectRef}: sólo TEST está autorizado`,
      409
    );
  }
}

async function authorizeClient(parsed, env, fetchImpl) {
  const config = loadRuntimeConfig(env);
  assertTestProject(config);
  const authenticatedUserId = await resolveAuthenticatedUser(fetchImpl, config);
  if (authenticatedUserId !== parsed.userId) {
    return {
      config,
      denied: {
        status: "unauthorized",
        role: "client",
        user_id: parsed.userId,
        reason: "authenticated_user_mismatch",
      },
    };
  }
  const roleAllowed = await verifyRole(fetchImpl, config, parsed.userId, "client");
  if (!roleAllowed) {
    return {
      config,
      denied: {
        status: "unauthorized",
        role: "client",
        user_id: parsed.userId,
        reason: "role_or_account_mismatch",
      },
    };
  }
  return { config, denied: null };
}

function serviceView(row) {
  return {
    id: row?.id ?? null,
    numero: row?.numero ?? null,
    estado: row?.estado ?? null,
    proveedor_id: row?.proveedor_id ?? null,
  };
}

function assertRequestScope(row, parsed) {
  if (!row) return null;
  if (
    row.cliente_id !== parsed.userId ||
    row.metadata?.request_draft_id !== parsed.requestId
  ) {
    throw new UgoMcpError(
      "service_scope_mismatch",
      "La solicitud recibida no coincide con el cliente y requestId autorizados",
      502
    );
  }
  try {
    assertUuid(row.id, "serviceId");
  } catch {
    throw new UgoMcpError(
      "backend_invalid_response",
      "Supabase no devolvió un identificador de solicitud válido",
      502
    );
  }
  if (typeof row.estado !== "string" || !row.estado.trim()) {
    throw new UgoMcpError(
      "backend_invalid_response",
      "Supabase no devolvió el estado persistido de la solicitud",
      502
    );
  }
  return row;
}

async function findExistingRequest(parsed, config, fetchImpl) {
  const params = new URLSearchParams({
    select: "id,numero,estado,cliente_id,proveedor_id,metadata",
    cliente_id: `eq.${parsed.userId}`,
    "metadata->>request_draft_id": `eq.${parsed.requestId}`,
    // Two rows are enough to detect an ambiguous idempotency key. Never pick
    // the first row when the backend returns more than one match.
    limit: "2",
  });
  const rows = await fetchJson(
    fetchImpl,
    `${config.supabaseUrl}/rest/v1/servicios?${params.toString()}`,
    config
  );
  if (!Array.isArray(rows) || rows.length > 1) {
    throw new UgoMcpError(
      "backend_invalid_response",
      "Supabase devolvió una respuesta inválida para requestId",
      502
    );
  }
  return assertRequestScope(rows[0] ?? null, parsed);
}

function existingResult(parsed, row) {
  return {
    status: "ok",
    role: "client",
    user_id: parsed.userId,
    request_id: parsed.requestId,
    service: serviceView(row),
    idempotent: true,
  };
}

export async function createServiceRequest(
  input,
  { env = process.env, fetchImpl = globalThis.fetch } = {}
) {
  if (typeof fetchImpl !== "function") {
    throw new UgoMcpError("runtime_error", "fetch no está disponible", 500);
  }
  const parsed = validateServiceRequestInput(input);
  const { config, denied } = await authorizeClient(parsed, env, fetchImpl);
  if (denied) return denied;

  const existing = await findExistingRequest(parsed, config, fetchImpl);
  if (existing) return existingResult(parsed, existing);

  // Only client-owned request fields are accepted. Assignment, lifecycle,
  // pricing, payment and arbitrary metadata remain server/database controlled.
  const body = {
    cliente_id: parsed.userId,
    categoria_id: parsed.categoryId,
    estado: "buscando",
    descripcion: parsed.description,
    direccion_cliente: parsed.address,
    programado_para: parsed.scheduledFor,
    urgencia: parsed.urgency,
    metadata: {
      source: "mcp",
      request_draft_id: parsed.requestId,
      demo: false,
    },
  };

  let inserted;
  try {
    inserted = await fetchJson(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/servicios`,
      config,
      {
        method: "POST",
        body,
        headers: { Prefer: "return=representation" },
      }
    );
  } catch (error) {
    // The unique (cliente_id, request_draft_id) index makes retries safe. A
    // lost response or a uniqueness conflict is reconciled by reading first.
    const persisted = await findExistingRequest(parsed, config, fetchImpl);
    if (persisted) return existingResult(parsed, persisted);
    throw error;
  }

  const row = Array.isArray(inserted)
    ? inserted.length === 1 ? inserted[0] : null
    : inserted;
  // A present foreign ownership/requestId is a scope violation, not something
  // to hide by reconciling to a different row.
  if (row && typeof row === "object" && !Array.isArray(row) && (
    (row.cliente_id && row.cliente_id !== parsed.userId) ||
    (row.metadata?.request_draft_id && row.metadata.request_draft_id !== parsed.requestId)
  )) {
    throw new UgoMcpError(
      "service_scope_mismatch",
      "El backend creó la solicitud para otro cliente o requestId",
      502
    );
  }

  const complete = row && typeof row === "object" && !Array.isArray(row) &&
    typeof row.id === "string" && typeof row.estado === "string" && row.estado.trim() &&
    row.cliente_id === parsed.userId && row.metadata?.request_draft_id === parsed.requestId;
  if (!complete) {
    // Empty objects, arrays without exactly one row, and partial representations
    // are not successful creates. Read the idempotency key before deciding.
    const persisted = await findExistingRequest(parsed, config, fetchImpl);
    if (persisted) {
      return { ...existingResult(parsed, persisted), reconciled: true };
    }
    throw new UgoMcpError(
      "backend_invalid_response",
      "Supabase no confirmó una solicitud completa y propia",
      502
    );
  }
  assertRequestScope(row, parsed);

  return {
    status: "ok",
    role: "client",
    user_id: parsed.userId,
    request_id: parsed.requestId,
    service: serviceView(row),
    idempotent: false,
  };
}
