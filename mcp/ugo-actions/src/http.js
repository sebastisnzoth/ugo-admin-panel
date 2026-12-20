import {
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  oauthMetadataResponse,
} from "@modelcontextprotocol/server";
import { createUgoActionsServer, READ_ONLY_TOOL_NAMES } from "./server.js";
import { backendFetch } from "./currentJob.js";
import {
  parseSupabaseDestination,
  RuntimeConfigError,
} from "./runtimeConfig.js";
import { JwtSecurityError, verifyJwtWithJwks } from "./jwtJwks.js";
import { OAuthBindingError, selectAuthoritativeOAuthGrant } from "./oauthBinding.js";

// Supabase currently supports only these OIDC scopes. They control UserInfo/
// ID-token claims, NOT database permissions. Ownership and RLS remain the
// database authorization boundary; do not invent ugo:read/ugo:write scopes.
export const UGO_MCP_SCOPES = Object.freeze(["openid", "profile", "email", "phone"]);
export const UGO_MCP_TEST_PROJECT_REF = "tmossnqfwfwjrtzwcbmm";
export const UGO_MCP_MAX_TOKEN_BYTES = 8_192;
export const UGO_MCP_MAX_BODY_BYTES = 64 * 1024;
export const UGO_MCP_PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource/api/mcp";
export const UGO_MCP_AUTHORIZATION_SERVER_PATH = "/.well-known/oauth-authorization-server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const STANDARD_SCOPES = new Set(UGO_MCP_SCOPES);

export class UgoMcpHttpError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    this.name = "UgoMcpHttpError";
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function list(value) {
  return String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function required(value, name) {
  const result = text(value);
  if (!result) throw new UgoMcpHttpError(503, "configuration_required", `${name} no está configurado`);
  return result;
}

function assertPublishableKey(value) {
  if (/service_role/i.test(value) || /^sb_secret_/i.test(value)) {
    throw new UgoMcpHttpError(503, "invalid_configuration", "No se admite una credencial con privilegios o service_role");
  }
  const parts = value.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload?.role === "service_role") {
        throw new UgoMcpHttpError(503, "invalid_configuration", "No se admite una clave service_role");
      }
    } catch (error) {
      if (error instanceof UgoMcpHttpError) throw error;
      // Opaque publishable keys are valid; only inspect well-formed JWTs.
    }
  }
  return value;
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
}

function isLoopbackHostname(hostname) {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

function parseHttpUrl(value, label, { allowLocal = false } = {}) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new UgoMcpHttpError(503, "invalid_configuration", `${label} inválida`);
  }
  const local = isLoopbackHostname(parsed.hostname) && allowLocal;
  if (parsed.protocol !== "https:" && !local) {
    throw new UgoMcpHttpError(503, "invalid_configuration", `${label} debe usar HTTPS`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new UgoMcpHttpError(503, "invalid_configuration", `${label} inválida`);
  }
  return parsed;
}

function configuredResourceUrl(env) {
  const configured = text(env.UGO_MCP_RESOURCE_URL);
  if (!configured) return null;
  const parsed = parseHttpUrl(configured, "UGO_MCP_RESOURCE_URL", {
    allowLocal: env.UGO_MCP_ALLOW_LOCAL === "true",
  });
  if (parsed.pathname.replace(/\/+$/, "") !== "/api/mcp") {
    throw new UgoMcpHttpError(503, "invalid_configuration", "UGO_MCP_RESOURCE_URL debe terminar en /api/mcp");
  }
  return parsed;
}

export function getUgoMcpRuntimeConfig(env = process.env) {
  // SUPABASE_URL/SUPABASE_ANON_KEY are aliases only; they never bypass the
  // explicit expected ref or the shared destination validator.
  const supabaseUrl = required(
    env.UGO_MCP_SUPABASE_URL || env.SUPABASE_URL,
    "UGO_MCP_SUPABASE_URL"
  );
  const publishableKey = assertPublishableKey(required(
    env.UGO_MCP_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY,
    "UGO_MCP_SUPABASE_PUBLISHABLE_KEY"
  ));
  const expectedProjectRef = required(
    env.UGO_MCP_EXPECTED_PROJECT_REF,
    "UGO_MCP_EXPECTED_PROJECT_REF"
  );
  try {
    const destination = parseSupabaseDestination(supabaseUrl, expectedProjectRef, {
      allowLocal: env.UGO_MCP_ALLOW_LOCAL === "true",
    });
    return { ...destination, publishableKey, expectedProjectRef };
  } catch (error) {
    if (error instanceof RuntimeConfigError) {
      throw new UgoMcpHttpError(error.status, error.code, error.message);
    }
    throw error;
  }
}

function resourceForRequest(request, env) {
  const configured = configuredResourceUrl(env);
  if (configured) return configured.toString().replace(/\/$/, "");
  // Never reflect an arbitrary Host into discovery metadata on a deployed
  // endpoint. Loopback development or an exact configured allowlist may derive
  // it; an arbitrary Host can never become the advertised resource.
  const requestUrl = new URL(request.url);
  const allowedHosts = list(env.UGO_MCP_ALLOWED_HOSTS).map((host) => host.toLowerCase());
  const local = isLoopbackHostname(requestUrl.hostname) && env.UGO_MCP_ALLOW_LOCAL === "true";
  const explicitlyAllowed = allowedHosts.includes(requestUrl.host.toLowerCase());
  if (!local && !explicitlyAllowed) {
    throw new UgoMcpHttpError(503, "resource_url_required", "UGO_MCP_RESOURCE_URL es requerida para el MCP público");
  }
  if (requestUrl.protocol !== "https:" && !local) {
    throw new UgoMcpHttpError(503, "invalid_configuration", "El recurso MCP público requiere HTTPS");
  }
  requestUrl.pathname = "/api/mcp";
  requestUrl.search = "";
  requestUrl.hash = "";
  return requestUrl.toString().replace(/\/$/, "");
}

function metadataFor(request, env) {
  const config = getUgoMcpRuntimeConfig(env);
  const resource = resourceForRequest(request, env);
  const metadataUrl = getOAuthProtectedResourceMetadataUrl(new URL(resource));
  return {
    metadataUrl,
    body: {
      resource,
      authorization_servers: [`${config.supabaseUrl}/auth/v1`],
      scopes_supported: [...UGO_MCP_SCOPES],
      bearer_methods_supported: ["header"],
      resource_name: "UGO Actions MCP · TEST",
    },
  };
}

export function getUgoMcpMetadata(request, env = process.env) {
  validateUgoMcpRequest(request, env);
  return metadataFor(request, env).body;
}

function authorizationServerMetadata(config) {
  const issuer = `${config.supabaseUrl}/auth/v1`;
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    userinfo_endpoint: `${issuer}/oauth/userinfo`,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [...UGO_MCP_SCOPES],
    token_endpoint_auth_methods_supported: ["none"],
  };
}

function discoveryOptions(request, env) {
  const config = getUgoMcpRuntimeConfig(env);
  const resource = resourceForRequest(request, env);
  return {
    oauthMetadata: authorizationServerMetadata(config),
    resourceServerUrl: new URL(resource),
    scopesSupported: [...UGO_MCP_SCOPES],
    resourceName: "UGO Actions MCP · TEST",
    dangerouslyAllowInsecureIssuerUrl: env.UGO_MCP_ALLOW_LOCAL === "true",
  };
}

function oauthError(error, resourceMetadataUrl) {
  const status = error instanceof UgoMcpHttpError ? error.status : 500;
  const code = error instanceof UgoMcpHttpError ? error.code : "server_error";
  const challengeable = status === 401 || status === 403;
  const challenge = challengeable
    ? `Bearer error="${code}"${resourceMetadataUrl ? `, resource_metadata="${resourceMetadataUrl}"` : ""}`
    : "";
  return jsonResponse(
    { error: code, error_description: error instanceof Error ? error.message : "MCP authorization failed" },
    status,
    challenge ? { "www-authenticate": challenge } : {}
  );
}

function assertUuid(value, label) {
  if (!UUID_RE.test(text(value))) {
    throw new UgoMcpHttpError(401, "invalid_token", `${label} inválido`);
  }
  return text(value);
}

function authHeaders(config, token) {
  return {
    accept: "application/json",
    apikey: config.publishableKey,
    authorization: `Bearer ${token}`,
  };
}

async function readAuthJson(fetchImpl, url, config, token, { grants = false } = {}) {
  let response;
  try {
    response = await backendFetch(fetchImpl, url, config, {
      headers: authHeaders(config, token),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new UgoMcpHttpError(503, "server_error", "No se pudo validar la sesión con Supabase Auth");
  }
  if (!response?.ok) {
    if (grants && response?.status === 404) {
      throw new UgoMcpHttpError(503, "oauth_server_unavailable", "Supabase Auth OAuth Server no está habilitado");
    }
    if (response?.status === 401 || response?.status === 403) {
      throw new UgoMcpHttpError(401, "invalid_token", "Token de acceso inválido, expirado o revocado");
    }
    throw new UgoMcpHttpError(502, "server_error", "Supabase Auth no pudo validar el token");
  }
  try {
    return await response.json();
  } catch {
    throw new UgoMcpHttpError(502, "server_error", "Supabase Auth devolvió una respuesta inválida");
  }
}

async function readJwksJson(fetchImpl, config) {
  let response;
  try {
    response = await backendFetch(
      fetchImpl,
      `${config.supabaseUrl}/auth/v1/.well-known/jwks.json`,
      config,
      {
        // JWKS is public key metadata. Never forward the caller's bearer token.
        headers: { accept: "application/json", apikey: config.publishableKey },
        signal: AbortSignal.timeout(12_000),
      }
    );
  } catch {
    throw new UgoMcpHttpError(503, "invalid_jwks", "No se pudo obtener el JWKS oficial de Supabase TEST");
  }
  if (!response?.ok) {
    throw new UgoMcpHttpError(503, "invalid_jwks", "JWKS oficial de Supabase TEST no disponible");
  }
  try {
    return await response.json();
  } catch {
    throw new UgoMcpHttpError(503, "invalid_jwks", "JWKS oficial de Supabase TEST inválido");
  }
}

function securityHttpError(error) {
  if (error instanceof UgoMcpHttpError) return error;
  if (error instanceof JwtSecurityError) {
    if (error.status >= 500) {
      return new UgoMcpHttpError(error.status, error.code, error.message);
    }
    return new UgoMcpHttpError(401, "invalid_token", error.message);
  }
  if (error instanceof OAuthBindingError) {
    if (error.code === "oauth_binding_unavailable" || error.code === "oauth_binding_ambiguous") {
      return new UgoMcpHttpError(error.status, error.code, error.message);
    }
    if (error.code === "invalid_grants") {
      return new UgoMcpHttpError(502, "invalid_grants", error.message);
    }
    return new UgoMcpHttpError(401, "invalid_token", error.message);
  }
  return new UgoMcpHttpError(502, "server_error", "No se pudo validar la seguridad OAuth");
}

function grantScopes(grant) {
  if (Array.isArray(grant?.scopes)) return grant.scopes.map(text).filter(Boolean);
  if (typeof grant?.scope === "string") return grant.scope.split(/\s+/).map(text).filter(Boolean);
  return [];
}

/**
 * Verify the JWT signature and claims with the pinned TEST JWKS, then make a
 * second Auth request to /auth/v1/user. Only a grant response that explicitly
 * exposes the required user/session/client relationship can authorize access;
 * a decoded JWT or a UUID by itself is never sufficient.
 */
export function createUgoMcpTokenVerifier({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") {
    throw new UgoMcpHttpError(503, "server_error", "fetch no está disponible");
  }
  const config = getUgoMcpRuntimeConfig(env);
  return async function verifyAccessToken(token) {
    const value = text(token);
    if (!value || Buffer.byteLength(value, "utf8") > UGO_MCP_MAX_TOKEN_BYTES || /\s/.test(value)) {
      throw new UgoMcpHttpError(401, "invalid_token", "Token de acceso inválido");
    }

    let claims;
    try {
      const jwks = await readJwksJson(fetchImpl, config);
      claims = verifyJwtWithJwks({
        token: value,
        jwks,
        issuer: `${config.supabaseUrl}/auth/v1`,
        audience: "authenticated",
      });
    } catch (error) {
      throw securityHttpError(error);
    }

    // Keep Auth's user lookup as an independent check, not as a replacement
    // for cryptographic verification of the access token.
    const user = await readAuthJson(
      fetchImpl,
      `${config.supabaseUrl}/auth/v1/user`,
      config,
      value
    );
    const userId = assertUuid(user?.id, "user id");
    const subject = assertUuid(claims.sub, "sub");
    const userIdClaim = assertUuid(claims.user_id, "user_id");
    if (
      subject !== userId ||
      userIdClaim !== userId ||
      claims.role !== "authenticated" ||
      user?.role === "service_role" ||
      user?.app_metadata?.role === "service_role"
    ) {
      throw new UgoMcpHttpError(401, "invalid_token", "La sesión no coincide con el token");
    }
    const sessionId = assertUuid(claims.session_id, "session_id");
    const clientId = assertUuid(claims.client_id, "client_id");
    const expiresAt = claims.exp;

    const grants = await readAuthJson(
      fetchImpl,
      `${config.supabaseUrl}/auth/v1/user/oauth/grants`,
      config,
      value,
      { grants: true }
    );
    let grant;
    try {
      grant = selectAuthoritativeOAuthGrant({ grants, userId, sessionId, clientId });
    } catch (error) {
      throw securityHttpError(error);
    }
    const scopes = [...new Set(grantScopes(grant))];
    if (!scopes.length || scopes.some((scope) => !STANDARD_SCOPES.has(scope))) {
      throw new UgoMcpHttpError(403, "insufficient_scope", "El grant OAuth contiene scopes no admitidos");
    }
    const tokenScopes = typeof claims.scope === "string"
      ? [...new Set(claims.scope.split(/\s+/).map(text).filter(Boolean))]
      : [];
    if (tokenScopes.some((scope) => !STANDARD_SCOPES.has(scope) || !scopes.includes(scope))) {
      throw new UgoMcpHttpError(403, "insufficient_scope", "El token contiene scopes no concedidos");
    }
    return {
      token: value,
      clientId,
      scopes,
      expiresAt,
      extra: { userId, sessionId },
    };
  };
}

function requestOrigin(request, env) {
  const origin = text(request.headers.get("origin"));
  if (!origin) return null;
  if (origin === "null") throw new UgoMcpHttpError(403, "invalid_request", "Origin no autorizado");
  let originUrl;
  try {
    originUrl = new URL(origin);
  } catch {
    throw new UgoMcpHttpError(403, "invalid_request", "Origin no autorizado");
  }
  if (originUrl.origin !== origin) throw new UgoMcpHttpError(403, "invalid_request", "Origin no autorizado");
  const allowedOrigins = list(env.UGO_MCP_ALLOWED_ORIGINS).map((value) => {
    try { return new URL(value).origin; } catch { return value; }
  });
  const requestUrl = new URL(request.url);
  if (originUrl.origin !== requestUrl.origin && !allowedOrigins.includes(originUrl.origin)) {
    throw new UgoMcpHttpError(403, "invalid_request", "Origin no autorizado");
  }
  return originUrl.origin;
}

export function getUgoMcpCorsHeaders(request, env = process.env) {
  const headers = new Headers();
  try {
    const origin = requestOrigin(request, env);
    if (!origin) return headers;
    headers.set("access-control-allow-origin", origin);
    headers.set("vary", "Origin");
    if (request.method.toUpperCase() === "OPTIONS") {
      headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
      headers.set("access-control-allow-headers", "authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id");
      headers.set("vary", "Origin, Access-Control-Request-Headers");
    }
  } catch { /* rejected origins must not receive CORS permission */ }
  return headers;
}

function withCors(request, response, env) {
  const headers = new Headers(response.headers);
  headers.delete("access-control-allow-origin");
  headers.delete("access-control-allow-methods");
  headers.delete("access-control-allow-headers");
  const cors = getUgoMcpCorsHeaders(request, env);
  cors.forEach((value, name) => {
    if (name !== "vary") headers.set(name, value);
  });
  const vary = [headers.get("vary"), cors.get("vary")].filter(Boolean).join(", ");
  if (vary) headers.set("vary", vary);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function validateUgoMcpRequest(request, env = process.env) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    throw new UgoMcpHttpError(400, "invalid_request", "URL inválida");
  }
  const pathname = url.pathname.replace(/\/+$/, "");
  if (
    pathname !== "/api/mcp" &&
    pathname !== UGO_MCP_PROTECTED_RESOURCE_PATH &&
    pathname !== UGO_MCP_AUTHORIZATION_SERVER_PATH
  ) {
    throw new UgoMcpHttpError(404, "not_found", "Ruta MCP no encontrada");
  }
  const localRequest = isLoopbackHostname(url.hostname) && env.UGO_MCP_ALLOW_LOCAL === "true";
  if (url.protocol !== "https:" && !localRequest) {
    throw new UgoMcpHttpError(403, "invalid_request", "El MCP público requiere HTTPS");
  }
  const allowedHosts = list(env.UGO_MCP_ALLOWED_HOSTS).map((host) => host.toLowerCase());
  const configuredResource = configuredResourceUrl(env);
  const expectedHosts = configuredResource
    ? [configuredResource.host.toLowerCase()]
    : allowedHosts;
  if (expectedHosts.length && !expectedHosts.includes(url.host.toLowerCase())) {
    throw new UgoMcpHttpError(403, "invalid_request", "Host no autorizado");
  }
  if (!expectedHosts.length && !localRequest) {
    throw new UgoMcpHttpError(503, "resource_url_required", "Configurá UGO_MCP_RESOURCE_URL o UGO_MCP_ALLOWED_HOSTS");
  }
  const hostHeader = text(request.headers.get("host"));
  if (hostHeader && hostHeader.toLowerCase() !== url.host.toLowerCase()) {
    throw new UgoMcpHttpError(403, "invalid_request", "Host no coincide con la URL");
  }
  requestOrigin(request, env);
  return url;
}

function bearerToken(request) {
  const header = text(request.headers.get("authorization"));
  if (!/^Bearer\s+\S+$/i.test(header)) {
    throw new UgoMcpHttpError(401, "invalid_token", "Se requiere un Bearer token");
  }
  return header.replace(/^Bearer\s+/i, "");
}

function writeClientPolicy(env) {
  if (env.UGO_MCP_ALLOW_WRITES !== "true") return { enabled: false, clientIds: new Set() };
  const clientIds = list(env.UGO_MCP_WRITE_CLIENT_IDS);
  if (!clientIds.length || clientIds.some((id) => !UUID_RE.test(id))) {
    throw new UgoMcpHttpError(503, "write_client_allowlist_required", "UGO_MCP_WRITE_CLIENT_IDS es requerida para habilitar mutaciones");
  }
  return { enabled: true, clientIds: new Set(clientIds) };
}

export function createUgoMcpHttpHandler({
  env = process.env,
  fetchImpl = globalThis.fetch,
  verifyToken = null,
  confirmationManager = null,
} = {}) {
  const runtimeConfig = getUgoMcpRuntimeConfig(env);
  const verifier = verifyToken || createUgoMcpTokenVerifier({ env, fetchImpl });
  const writes = writeClientPolicy(env);
  // HTTP rounds are separate requests. A caller may inject one shared manager
  // across one-shot adapters; the handler never takes ownership of it.
  // Never create a legacy confirmation manager as an HTTP fallback. Mutation
  // handlers in server.js reject calls when no complete manager was injected.
  const confirmations = confirmationManager || null;
  const toolEnv = {
    ...env,
    UGO_MCP_SUPABASE_URL: runtimeConfig.supabaseUrl,
    UGO_MCP_SUPABASE_PUBLISHABLE_KEY: runtimeConfig.publishableKey,
    UGO_MCP_EXPECTED_PROJECT_REF: runtimeConfig.expectedProjectRef,
  };
  const sdkHandler = createMcpHandler(
    (context) => {
      const authInfo = context.authInfo;
      if (!authInfo?.token || !authInfo?.clientId) throw new Error("MCP request has no verified authInfo");
      const canWrite = writes.enabled && writes.clientIds.has(authInfo.clientId);
      return createUgoActionsServer({
        env: { ...toolEnv, UGO_MCP_USER_ACCESS_TOKEN: authInfo.token },
        fetchImpl,
        confirmationManager: confirmations,
        principal: {
          kind: "http",
          token: authInfo.token,
          clientId: authInfo.clientId,
          userId: authInfo.extra?.userId || "",
          sessionId: authInfo.extra?.sessionId || "",
        },
        // HTTP writes require server opt-in, an exact OAuth client allowlist
        // entry and a complete injected confirmation manager.
        allowWrites: canWrite,
        allowedTools: canWrite ? null : READ_ONLY_TOOL_NAMES,
      });
    },
    {
      legacy: "stateless",
      maxRequestBodySize: UGO_MCP_MAX_BODY_BYTES,
    }
  );

  return {
    async fetch(request) {
      const respond = response => withCors(request, response, env);
      try {
        const url = validateUgoMcpRequest(request, env);
        const discovery = oauthMetadataResponse(request, discoveryOptions(request, env));
        if (discovery) return respond(discovery);
        if (request.method.toUpperCase() === "OPTIONS") {
          return respond(jsonResponse({}, 200, { allow: "GET, POST, OPTIONS" }));
        }
        if (url.searchParams.get("metadata") === "1") {
          if (request.method !== "GET") return respond(jsonResponse({ error: "method_not_allowed" }, 405, { allow: "GET" }));
          return respond(jsonResponse(metadataFor(request, env).body));
        }
        if (request.method !== "POST") {
          return respond(jsonResponse({ error: "method_not_allowed" }, 405, { allow: "POST" }));
        }
        const authInfo = await verifier(bearerToken(request));
        const metadataUrl = metadataFor(request, env).metadataUrl;
        return respond(await sdkHandler.fetch(request, { authInfo: { ...authInfo, resourceMetadataUrl: metadataUrl } }));
      } catch (error) {
        let metadataUrl = "";
        try {
          metadataUrl = metadataFor(request, env).metadataUrl;
        } catch { /* preserve the original authorization error */ }
        return respond(oauthError(error, metadataUrl));
      }
    },
    close: async () => {
      await sdkHandler.close();
      // An injected manager is owned by the caller and remains shared across
      // one-shot requests. There is no HTTP-owned legacy manager to close.
    },
  };
}

// Vercel's Node adapter creates a fresh SDK handler for each HTTP request.
// A confirmation manager must be injected by the caller when mutations are
// enabled. No module-scope legacy registry is created or shared implicitly.
export async function handleUgoMcpRequest(request, options = {}) {
  const handler = createUgoMcpHttpHandler(options);
  try {
    return await handler.fetch(request);
  } finally {
    await handler.close();
  }
}
