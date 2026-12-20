const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class OAuthBindingError extends Error {
  constructor(code, message, status = 401) {
    super(message);
    this.name = "OAuthBindingError";
    this.code = code;
    this.status = status;
  }
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function explicitlyRevoked(grant) {
  return grant.revoked === true ||
    grant.active === false ||
    grant.revoked_at != null ||
    (typeof grant.status === "string" && ["revoked", "disabled", "inactive"].includes(grant.status.trim().toLowerCase()));
}

/**
 * Required authoritative contract — not an assertion about Supabase's current
 * response schema. Every grant for the client must explicitly expose user_id
 * and session_id, in addition to client.id. If Auth cannot provide that
 * relationship, the caller must fail closed; a UUID or user_metadata is not a
 * substitute. Exactly one grant must match all four principals.
 */
export function selectAuthoritativeOAuthGrant({
  grants,
  userId,
  sessionId,
  clientId,
} = {}) {
  if (!Array.isArray(grants) || grants.some(grant => !isObject(grant))) {
    throw new OAuthBindingError("invalid_grants", "Supabase Auth devolvió grants inválidos", 502);
  }
  if (![userId, sessionId, clientId].every(value => UUID_RE.test(text(value)))) {
    throw new OAuthBindingError("invalid_principal", "Principal OAuth inválido");
  }
  const clientGrants = grants.filter(grant => text(grant?.client?.id) === clientId);
  if (clientGrants.length === 0 || clientGrants.some(explicitlyRevoked)) {
    throw new OAuthBindingError("grant_revoked", "El grant OAuth fue revocado");
  }
  const authoritative = clientGrants.every(grant =>
    UUID_RE.test(text(grant.user_id)) && UUID_RE.test(text(grant.session_id))
  );
  if (!authoritative) {
    throw new OAuthBindingError(
      "oauth_binding_unavailable",
      "Supabase Auth no expone el binding autoritativo sesión/usuario/grant requerido",
      503
    );
  }
  const matches = clientGrants.filter(grant =>
    text(grant.user_id) === userId && text(grant.session_id) === sessionId
  );
  if (matches.length === 0) {
    throw new OAuthBindingError(
      "oauth_binding_mismatch",
      "La sesión, el usuario o el cliente no coinciden con el grant OAuth"
    );
  }
  if (matches.length !== 1) {
    throw new OAuthBindingError(
      "oauth_binding_ambiguous",
      "El binding OAuth es ambiguo",
      503
    );
  }
  return matches[0];
}
