// UGO MCP Edge security policy. The caller supplies the user-scoped client and
// JWT claims already verified by Supabase middleware. This module never trusts
// user_metadata, app_metadata, UserInfo, or model-supplied roles.

export const UGO_MCP_TEST_PROJECT_REF = "tmossnqfwfwjrtzwcbmm";
export const UGO_MCP_TEST_SUPABASE_URL = `https://${UGO_MCP_TEST_PROJECT_REF}.supabase.co`;
export const UGO_MCP_SESSION_GUARD_RPC = "ugo_mcp_oauth_session_valid_v1";
export const UGO_MCP_AUTHENTICATED_AUDIENCE = "authenticated";

// Auth uses UUIDv4 for these records. Restricting accepted versions also avoids
// silently normalizing malformed identifiers.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class UgoEdgeAuthError extends Error {
  constructor(code, message, status = 401) {
    super(message);
    this.name = "UgoEdgeAuthError";
    this.code = code;
    this.status = status;
  }
}

function deny(code, message, status = 401) {
  throw new UgoEdgeAuthError(code, message, status);
}

function uuid(value) {
  return typeof value === "string" && UUID_RE.test(value) ? value.toLowerCase() : null;
}

/** Accept only a publishable TEST key, never a secret or service-role JWT. */
export function assertPublishableKey(value) {
  if (typeof value !== "string" || !value || /^sb_secret_/i.test(value) || /service_role/i.test(value)) {
    deny("publishable_key_required", "Se requiere una clave publishable de TEST, nunca service_role", 503);
  }
  const parts = value.split(".");
  if (parts.length === 3) {
    try {
      const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
      const payload = JSON.parse(atob(padded));
      if (payload?.role === "service_role") {
        deny("publishable_key_required", "La clave JWT no es publishable", 503);
      }
    } catch (error) {
      if (error instanceof UgoEdgeAuthError) throw error;
      deny("publishable_key_required", "La clave JWT publishable está mal formada", 503);
    }
  }
  return value;
}

/** Parse an explicit, non-empty OAuth client allowlist. `*` is not accepted. */
export function parseAllowedClientIds(value, { allowEmpty = false } = {}) {
  const values = value instanceof Set
    ? [...value]
    : Array.isArray(value)
      ? value
      : typeof value === "string"
        ? (allowEmpty && value.trim() === "" ? [] : value.split(","))
        : [];
  const ids = new Set();
  for (const entry of values) {
    const id = uuid(String(entry ?? "").trim());
    if (!id) {
      deny("oauth_client_allowlist_invalid", "UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS contiene un UUID inválido", 503);
    }
    ids.add(id);
  }
  if (ids.size === 0 && !allowEmpty) {
    deny("oauth_client_allowlist_required", "UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS debe contener al menos un cliente OAuth autorizado", 503);
  }
  return ids;
}

/**
 * Validate claims already verified by withSupabase as defense in depth.
 * `sub` is the user identity; Auth access tokens do not consistently declare
 * user_id. The database session guard, not metadata, binds session and client.
 */
export function validateOAuthClaims(claims, {
  allowedClientIds,
  issuer,
  audience = UGO_MCP_AUTHENTICATED_AUDIENCE,
  now = Date.now(),
} = {}) {
  const allowed = parseAllowedClientIds(allowedClientIds);
  const current = Math.floor(now / 1000);
  if (!Number.isSafeInteger(current)) {
    deny("invalid_configuration", "El reloj de validación no es válido", 503);
  }
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) {
    deny("invalid_token", "Claims JWT ausentes", 401);
  }
  const userId = uuid(claims.sub);
  const sessionId = uuid(claims.session_id);
  const clientId = uuid(claims.client_id);
  if (!userId || !sessionId || !clientId) {
    deny("invalid_token", "sub, session_id y client_id deben ser UUID", 401);
  }
  if (claims.role !== "authenticated") {
    deny("invalid_token", "El token no es authenticated", 401);
  }
  if (typeof issuer !== "string" || !issuer || claims.iss !== issuer) {
    deny("invalid_token", "El issuer no coincide con UGO TEST", 401);
  }
  const validAudience = claims.aud === audience ||
    (Array.isArray(claims.aud) && claims.aud.length === 1 && claims.aud[0] === audience);
  if (!validAudience) {
    deny("invalid_token", "La audience no coincide con authenticated", 401);
  }
  if (!Number.isSafeInteger(claims.exp) || !Number.isSafeInteger(claims.iat)) {
    deny("invalid_token", "La temporalidad JWT es inválida", 401);
  }
  if (claims.exp <= current) {
    deny("token_expired", "El access token expiró", 401);
  }
  if (claims.iat > current + 60 || claims.iat >= claims.exp) {
    deny("invalid_token", "La temporalidad JWT es inválida", 401);
  }
  if (claims.nbf !== undefined &&
      (!Number.isSafeInteger(claims.nbf) || claims.nbf > current + 60 || claims.nbf >= claims.exp)) {
    deny("invalid_token", "La temporalidad JWT es inválida", 401);
  }
  if (!allowed.has(clientId)) {
    deny("unauthorized_client", "El cliente OAuth no está autorizado para UGO MCP", 403);
  }
  return { userId, sessionId, clientId };
}

/** Only the canonical UGO profile values determine the tool role. */
export function canonicalUgoRole(value) {
  if (value === "cliente") return "client";
  if (value === "proveedor") return "provider";
  return null;
}

/**
 * Bind legacy userId/role tool input to the verified identity. Returning null
 * intentionally produces identity_mismatch in the canonical server wrapper.
 * Tools without those fields pass through to their own canonical validation.
 */
export function bindUgoIdentity(input, identity) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const hasUserId = Object.prototype.hasOwnProperty.call(input, "userId");
  const hasRole = Object.prototype.hasOwnProperty.call(input, "role");
  if (!hasUserId && !hasRole) return input;
  if (input.userId !== identity.userId || input.role !== identity.role) return null;
  return input;
}

/**
 * Fail-closed request authorization. The RPC has no arguments: its SQL reads
 * auth.jwt() itself. Any RPC error, malformed response, or Auth/profile failure
 * denies. User/session/client values are never accepted from a tool caller.
 */
/**
 * @param {{ supabase: any, claims: any, allowedClientIds: Set<string>, issuer: string, audience?: string, now?: number }} options
 * @returns {Promise<{ userId: string, sessionId: string, clientId: string, role: "client" | "provider" }>}
 */
export async function authorizeUgoRequest({
  supabase,
  claims,
  allowedClientIds,
  issuer,
  audience = UGO_MCP_AUTHENTICATED_AUDIENCE,
  now = Date.now(),
} = {}) {
  if (!supabase || typeof supabase.rpc !== "function" || typeof supabase.from !== "function") {
    deny("session_guard_unavailable", "El cliente Supabase del usuario no está disponible", 503);
  }
  const identity = validateOAuthClaims(claims, {
    allowedClientIds,
    issuer,
    audience,
    now,
  });

  let guard;
  try {
    guard = await supabase.rpc(UGO_MCP_SESSION_GUARD_RPC);
  } catch {
    deny("session_guard_unavailable", "No se pudo consultar el control de sesión OAuth", 503);
  }
  if (!guard || typeof guard !== "object") {
    deny("session_guard_unavailable", "El control de sesión OAuth devolvió una respuesta inválida", 503);
  }
  if (guard.error) {
    deny("session_guard_unavailable", "El control de sesión OAuth no está disponible", 503);
  }
  if (typeof guard.data !== "boolean") {
    deny("session_guard_unavailable", "El control de sesión OAuth no devolvió un booleano", 503);
  }
  if (guard.data !== true) {
    deny("oauth_session_invalid", "La sesión, el cliente o el consentimiento OAuth no son válidos", 401);
  }

  let profileResult;
  try {
    profileResult = await supabase
      .from("usuarios")
      .select("id,tipo,activo")
      .eq("id", identity.userId)
      .maybeSingle();
  } catch {
    deny("profile_unavailable", "No se pudo leer el perfil canónico UGO", 503);
  }
  if (!profileResult || typeof profileResult !== "object" || !("data" in profileResult)) {
    deny("profile_unavailable", "No se pudo leer el perfil canónico UGO", 503);
  }
  if (profileResult.error) {
    deny("profile_unavailable", "No se pudo leer el perfil canónico UGO", 503);
  }
  const profile = profileResult.data;
  if (!profile || typeof profile !== "object" ||
      profile.id !== identity.userId || profile.activo !== true) {
    deny("profile_denied", "El perfil UGO no está activo o no pertenece a la sesión", 403);
  }
  const role = canonicalUgoRole(profile.tipo);
  if (!role) {
    deny("profile_denied", "El perfil UGO no tiene un rol Cliente o Proveedor válido", 403);
  }
  return { ...identity, role };
}
