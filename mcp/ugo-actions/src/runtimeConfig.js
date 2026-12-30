export const UGO_MCP_TEST_PROJECT_REF = "tmossnqfwfwjrtzwcbmm";
export const UGO_MCP_PRODUCTION_PROJECT_REF = "trfsjuseqjxlhrxuvdsm";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const PROJECT_REF_RE = /^[a-z0-9]+$/;

export class RuntimeConfigError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.name = "RuntimeConfigError";
    this.code = code;
    this.status = status;
  }
}

function required(value, name) {
  const result = String(value ?? "").trim();
  if (!result) throw new RuntimeConfigError("configuration_required", `${name} es obligatoria`);
  return result;
}

export function isLoopbackHostname(hostname) {
  return LOOPBACK_HOSTS.has(String(hostname || "").toLowerCase());
}

/**
 * Validate the complete Supabase destination, not a hostname substring.
 * Remote projects are always HTTPS on the exact <ref>.supabase.co host.
 * Loopback is a separate, explicit development exception and never changes
 * the expected logical project ref.
 */
export function parseSupabaseDestination(value, expectedProjectRef, { allowLocal = false } = {}) {
  const expected = required(expectedProjectRef, "UGO_MCP_EXPECTED_PROJECT_REF");
  if (!PROJECT_REF_RE.test(expected)) {
    throw new RuntimeConfigError("invalid_configuration", "UGO_MCP_EXPECTED_PROJECT_REF inválida");
  }
  if (expected !== UGO_MCP_TEST_PROJECT_REF) {
    throw new RuntimeConfigError("test_target_required", "El MCP sólo admite UGO TEST");
  }
  const raw = required(value, "UGO_MCP_SUPABASE_URL").replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new RuntimeConfigError("invalid_configuration", "UGO_MCP_SUPABASE_URL inválida");
  }
  const local = isLoopbackHostname(parsed.hostname);
  if (parsed.username || parsed.password || parsed.search || parsed.hash ||
      parsed.pathname !== "/" || (!local && parsed.port && parsed.port !== "443")) {
    throw new RuntimeConfigError("invalid_configuration", "UGO_MCP_SUPABASE_URL debe ser la raíz HTTPS del proyecto");
  }
  if (local && !allowLocal) {
    throw new RuntimeConfigError("wrong_project", "El loopback requiere UGO_MCP_ALLOW_LOCAL=true");
  }
  const allowedProtocol = parsed.protocol === "https:" ||
    (local && allowLocal && parsed.protocol === "http:");
  if (!allowedProtocol) {
    throw new RuntimeConfigError(
      "invalid_configuration",
      local ? "UGO_MCP_SUPABASE_URL local debe usar HTTP o HTTPS" : "UGO_MCP_SUPABASE_URL debe usar HTTPS"
    );
  }
  const expectedHostname = `${expected}.supabase.co`;
  if (!local && parsed.hostname.toLowerCase() !== expectedHostname) {
    throw new RuntimeConfigError("wrong_project", "El MCP apunta a un proyecto no autorizado");
  }
  // A loopback URL is a transport exception, not permission to select PROD.
  // Keep the logical ref explicit so every later ownership/config check uses
  // the same TEST identity.
  return {
    supabaseUrl: raw,
    projectRef: expected,
    expectedProjectRef: expected,
    local,
  };
}

/** Validate a request URL immediately before credentials are sent. */
export function assertSupabaseRequestUrl(value, config) {
  if (!config?.supabaseUrl) {
    throw new RuntimeConfigError("configuration_required", "UGO_MCP_SUPABASE_URL es obligatoria");
  }
  const destination = parseSupabaseDestination(
    config.supabaseUrl,
    config.expectedProjectRef || config.projectRef,
    { allowLocal: config.local === true }
  );
  let target;
  let base;
  try {
    target = new URL(value);
    base = new URL(destination.supabaseUrl);
  } catch {
    throw new RuntimeConfigError("invalid_configuration", "URL de Supabase inválida");
  }
  const basePath = base.pathname.replace(/\/+$/, "");
  const allowedPath = target.pathname === `${basePath}/auth/v1/user` ||
    target.pathname === `${basePath}/auth/v1/user/oauth/grants` ||
    target.pathname === `${basePath}/auth/v1/.well-known/jwks.json` ||
    target.pathname.startsWith(`${basePath}/rest/v1/`);
  if (target.origin !== base.origin || target.protocol !== base.protocol ||
      target.username || target.password || !allowedPath || target.hash) {
    throw new RuntimeConfigError("wrong_project", "El destino de Supabase no coincide con el proyecto esperado");
  }
  return target;
}
