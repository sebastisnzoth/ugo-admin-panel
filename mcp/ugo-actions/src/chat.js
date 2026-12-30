import {
  UgoMcpError,
  fetchJson,
} from "./currentJob.js";
import {
  authorizeActor,
  readOwnedService,
  validateServiceReadInput,
} from "./serviceReads.js";

export const CHAT_MESSAGE_MAX_LENGTH = 800;
export const CHAT_MESSAGE_SELECT = [
  "id",
  "servicio_id",
  "emisor_id",
  "emisor_rol",
  "contenido",
  "created_at",
  "leido_at",
].join(",");

// Keep this guard aligned with ServiceChat.tsx. The database trigger remains the
// authoritative boundary; this early check only gives MCP callers a useful error.
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const URL_RE = /(?:https?:\/\/|www\.|\b(?:[a-z0-9-]+\.)+(?:com\.br|com|net|org|io|app|dev|br)\b)/i;
const SOCIAL_RE = /\b(?:whats?app|wpp|telegram|instagram|facebook|t\.me|wa\.me)\b/i;
const HANDLE_RE = /(^|\s)@[a-z0-9_.-]{3,}/i;
const PHONE_RE = /\+?\d[\d\s().-]{5,}\d/g;

export function chatContainsContactDetails(value) {
  const text = String(value ?? "");
  if (EMAIL_RE.test(text) || URL_RE.test(text) || SOCIAL_RE.test(text) || HANDLE_RE.test(text)) {
    return true;
  }
  const phones = text.match(PHONE_RE) ?? [];
  return phones.some((candidate) => candidate.replace(/\D/g, "").length >= 8);
}

function validateLimit(value) {
  if (value == null || value === "") return 200;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new UgoMcpError("invalid_input", "limit debe ser un entero entre 1 y 200", 400);
  }
  return limit;
}

function validateClientMessageId(value) {
  if (value == null || value === "") {
    throw new UgoMcpError("invalid_input", "clientMessageId es requerido para idempotencia", 400);
  }
  const id = String(value).trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(id)) {
    throw new UgoMcpError("invalid_input", "clientMessageId debe tener 1-128 caracteres seguros", 400);
  }
  return id;
}

export function validateChatInput(input = {}) {
  const parsed = validateServiceReadInput(input);
  return { ...parsed, limit: validateLimit(input.limit) };
}

export function validateSendChatInput(input = {}) {
  const parsed = validateServiceReadInput(input);
  const content = String(input.content ?? "").trim();
  if (!content) throw new UgoMcpError("invalid_input", "content es requerido", 400);
  if (content.length > CHAT_MESSAGE_MAX_LENGTH) {
    throw new UgoMcpError("invalid_input", `content no puede superar ${CHAT_MESSAGE_MAX_LENGTH} caracteres`, 400);
  }
  if (chatContainsContactDetails(content)) {
    throw new UgoMcpError("contact_details_not_allowed", "No compartas datos de contacto fuera del chat seguro", 400);
  }
  return {
    ...parsed,
    content,
    clientMessageId: validateClientMessageId(input.clientMessageId),
  };
}

async function authorizeChat(input, { env, fetchImpl }) {
  const result = await authorizeActor(input, { env, fetchImpl });
  if (result.denied) return result;
  const service = await readOwnedService(
    result.parsed,
    result.config,
    fetchImpl,
    "id,numero,cliente_id,proveedor_id,estado"
  );
  if (!service) {
    return {
      ...result,
      service: null,
      denied: {
        status: "not_found_or_unauthorized",
        role: result.parsed.role,
        user_id: result.parsed.userId,
        service_id: result.parsed.serviceId,
        service: null,
      },
    };
  }
  if (!service.proveedor_id) {
    return {
      ...result,
      service,
      denied: {
        status: "unavailable",
        role: result.parsed.role,
        user_id: result.parsed.userId,
        service_id: result.parsed.serviceId,
        reason: "provider_not_assigned",
      },
    };
  }
  return { ...result, service, denied: null };
}

function sanitizeMessage(row, serviceId) {
  if (!row || row.servicio_id !== serviceId) {
    throw new UgoMcpError("chat_scope_mismatch", "El mensaje recibido no pertenece al serviceId solicitado", 502);
  }
  return {
    id: row.id ?? null,
    service_id: row.servicio_id,
    sender_role: row.emisor_rol ?? null,
    content: row.contenido ?? "",
    created_at: row.created_at ?? null,
    read_at: row.leido_at ?? null,
  };
}

async function findExistingMessage(parsed, clientMessageId, config, fetchImpl) {
  const params = new URLSearchParams({
    select: CHAT_MESSAGE_SELECT,
    servicio_id: `eq.${parsed.serviceId}`,
    emisor_id: `eq.${parsed.userId}`,
    datos: `cs.{"clientMessageId":${JSON.stringify(clientMessageId)}}`,
    limit: "1",
  });
  const rows = await fetchJson(
    fetchImpl,
    `${config.supabaseUrl}/rest/v1/mensajes?${params.toString()}`,
    config
  );
  return Array.isArray(rows) ? rows[0] ?? null : null;
}

export async function getServiceMessages(input, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new UgoMcpError("runtime_error", "fetch no está disponible", 500);
  }
  const parsed = validateChatInput(input);
  const { parsed: authorized, config, service, denied } = await authorizeChat(parsed, { env, fetchImpl });
  if (denied) return denied;

  const params = new URLSearchParams({
    select: CHAT_MESSAGE_SELECT,
    servicio_id: `eq.${authorized.serviceId}`,
    order: "created_at.asc",
    limit: String(parsed.limit),
  });
  const rows = await fetchJson(
    fetchImpl,
    `${config.supabaseUrl}/rest/v1/mensajes?${params.toString()}`,
    config
  );
  const messages = (Array.isArray(rows) ? rows : []).map((row) => sanitizeMessage(row, authorized.serviceId));
  return {
    status: "ok",
    role: authorized.role,
    user_id: authorized.userId,
    service_id: authorized.serviceId,
    service: {
      id: service.id,
      numero: service.numero ?? null,
      estado: service.estado,
    },
    messages,
  };
}

export async function sendServiceMessage(input, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new UgoMcpError("runtime_error", "fetch no está disponible", 500);
  }
  const parsed = validateSendChatInput(input);
  const { parsed: authorized, config, denied } = await authorizeChat(parsed, { env, fetchImpl });
  if (denied) return denied;
  // Never generate a fresh key on a retry: the canonical unique index and the
  // ambiguous-response reconciliation both depend on this exact identifier.
  const clientMessageId = parsed.clientMessageId;

  const existing = await findExistingMessage(authorized, clientMessageId, config, fetchImpl);
  if (existing) {
    return {
      status: "ok",
      role: authorized.role,
      user_id: authorized.userId,
      service_id: authorized.serviceId,
      idempotent: true,
      message: sanitizeMessage(existing, authorized.serviceId),
    };
  }

  const body = {
    servicio_id: authorized.serviceId,
    emisor_id: authorized.userId,
    emisor_rol: authorized.role === "client" ? "cliente" : "proveedor",
    contenido: parsed.content,
    datos: { source: "mcp", clientMessageId },
  };
  try {
    const rows = await fetchJson(
      fetchImpl,
      `${config.supabaseUrl}/rest/v1/mensajes`,
      config,
      {
        method: "POST",
        body,
        headers: { Prefer: "return=representation" },
      }
    );
    const inserted = Array.isArray(rows) ? rows[0] : rows;
    if (!inserted) {
      const persisted = await findExistingMessage(authorized, clientMessageId, config, fetchImpl);
      if (!persisted) throw new UgoMcpError("backend_invalid_response", "Supabase no confirma el mensaje guardado", 502);
      return {
        status: "ok",
        role: authorized.role,
        user_id: authorized.userId,
        service_id: authorized.serviceId,
        idempotent: true,
        reconciled: true,
        message: sanitizeMessage(persisted, authorized.serviceId),
      };
    }
    if (inserted.emisor_id !== authorized.userId || inserted.servicio_id !== authorized.serviceId) {
      throw new UgoMcpError("chat_scope_mismatch", "El mensaje guardado no coincide con la sesión y el serviceId", 502);
    }
    return {
      status: "ok",
      role: authorized.role,
      user_id: authorized.userId,
      service_id: authorized.serviceId,
      idempotent: false,
      message: sanitizeMessage(inserted, authorized.serviceId),
    };
  } catch (error) {
    // An INSERT can commit before its response is lost. Reconcile by the same
    // idempotency key instead of blindly retrying and duplicating the message.
    try {
      const persisted = await findExistingMessage(authorized, clientMessageId, config, fetchImpl);
      if (persisted) {
        return {
          status: "ok",
          role: authorized.role,
          user_id: authorized.userId,
          service_id: authorized.serviceId,
          idempotent: true,
          reconciled: true,
          message: sanitizeMessage(persisted, authorized.serviceId),
        };
      }
    } catch { /* preserve the original mutation error */ }
    const message = error instanceof Error ? error.message : "";
    if (/CONTACT_DETAILS_NOT_ALLOWED|datos de contacto/i.test(message)) {
      throw new UgoMcpError("contact_details_not_allowed", "No compartas datos de contacto fuera del chat seguro", 400);
    }
    throw error;
  }
}
