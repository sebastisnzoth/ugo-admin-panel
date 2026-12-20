import { pipeline } from "npm:@supabase/middleware@1.0.0";
import {
  fromSupabaseUrl,
  withOAuthProtectedResource,
  withSupabase,
} from "npm:@supabase/server@1.10.0";
import type { SupabaseContext, SupabaseEnv } from "npm:@supabase/server@1.10.0";
import { createMcpHandler } from "npm:@modelcontextprotocol/server@2.1.0";

// The packaging script copies the canonical source here before deployment.
// Do not copy or rewrite its matching, service, or messaging implementations.
import { createUgoActionsServer } from "./vendor/ugo-actions/src/server.js";
import {
  UGO_MCP_AUTHENTICATED_AUDIENCE,
  UGO_MCP_TEST_PROJECT_REF,
  UGO_MCP_TEST_SUPABASE_URL,
  UgoEdgeAuthError,
  assertPublishableKey,
  authorizeUgoRequest,
  bindUgoIdentity,
  parseAllowedClientIds,
} from "./security.mjs";

const AUTH_ISSUER = fromSupabaseUrl(UGO_MCP_TEST_SUPABASE_URL);
const RESOURCE_SERVER = `${UGO_MCP_TEST_SUPABASE_URL}/functions/v1/ugo-mcp`;
const JWKS_URL = `${UGO_MCP_TEST_SUPABASE_URL}/auth/v1/.well-known/jwks.json`;

function env(name: string): string {
  return Deno.env.get(name)?.trim() || "";
}

function withoutTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function readPublishableKey(): string {
  const direct = env("UGO_MCP_SUPABASE_PUBLISHABLE_KEY") || env("SUPABASE_PUBLISHABLE_KEY");
  if (direct) return assertPublishableKey(direct);
  const raw = env("SUPABASE_PUBLISHABLE_KEYS");
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
    if (typeof parsed.default === "string") {
      return assertPublishableKey(parsed.default);
    }
    const keys = Object.values(parsed).filter((value): value is string => typeof value === "string");
    // Do not guess between multiple named keys when default is absent.
    if (keys.length === 1) return assertPublishableKey(keys[0]);
  } catch (error) {
    if (error instanceof UgoEdgeAuthError) throw error;
  }
  return "";
}

type EdgeConfig = {
  supabaseUrl: string;
  publishableKey: string;
  allowedClientIds: Set<string>;
  middlewareEnv: SupabaseEnv;
};

function readEdgeConfig(): EdgeConfig {
  const supabaseUrl = withoutTrailingSlash(env("SUPABASE_URL"));
  const publicUrl = withoutTrailingSlash(env("SUPABASE_PUBLIC_URL"));
  const jwksUrl = withoutTrailingSlash(env("SUPABASE_JWKS_URL"));
  if (supabaseUrl !== UGO_MCP_TEST_SUPABASE_URL ||
      (publicUrl && publicUrl !== UGO_MCP_TEST_SUPABASE_URL) ||
      (jwksUrl && jwksUrl !== JWKS_URL)) {
    throw new UgoEdgeAuthError(
      "invalid_configuration",
      "La Edge Function sólo admite el proyecto UGO TEST verificado",
      503,
    );
  }
  const publishableKey = readPublishableKey();
  if (!publishableKey) {
    throw new UgoEdgeAuthError(
      "publishable_key_required",
      "Falta SUPABASE_PUBLISHABLE_KEY o SUPABASE_PUBLISHABLE_KEYS",
      503,
    );
  }
  return {
    supabaseUrl,
    publishableKey,
    // An empty allowlist permits only public OAuth discovery at cold start.
    // authorizeUgoRequest still calls parseAllowedClientIds without allowEmpty,
    // so every authenticated MCP request is denied until a real client UUID is
    // explicitly configured. No wildcard or provisional client is accepted.
    allowedClientIds: env("UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS")
      ? parseAllowedClientIds(env("UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS"))
      : new Set(),
    // Explicit overrides prevent automatic inheritance of SUPABASE_SECRET_KEY,
    // SUPABASE_SECRET_KEYS, or an inline JWKS from another environment.
    middlewareEnv: {
      url: UGO_MCP_TEST_SUPABASE_URL,
      publishableKeys: { default: publishableKey },
      secretKeys: {},
      jwks: new URL(JWKS_URL),
    },
  };
}

// Fail closed at cold start when the function cannot be configured for TEST.
// No request, including OAuth discovery, can bypass this configuration gate.
const EDGE_CONFIG = readEdgeConfig();

function bearerToken(request: Request): string {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  return match?.[1] || "";
}

function errorResponse(error: unknown): Response {
  const known = error instanceof UgoEdgeAuthError;
  const status = known ? error.status : 500;
  const code = known ? error.code : "internal_error";
  const description = known
    ? error.message
    : "UGO MCP no pudo completar la solicitud";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "cache-control": "no-store",
  };
  if (status === 401) headers["www-authenticate"] = `Bearer error="${code}"`;
  return new Response(JSON.stringify({ error: code, error_description: description }), {
    status,
    headers,
  });
}

async function handleMcpRequest(
  request: Request,
  context: SupabaseContext,
): Promise<Response> {
  try {
    const token = bearerToken(request);
    if (!token) {
      throw new UgoEdgeAuthError("invalid_token", "Falta el access token", 401);
    }

    // withSupabase has verified this JWT against the pinned TEST JWKS. The RPC
    // then validates the actual Auth session and consent before any tool runs.
    // The canonical profile supplies the only acceptable UGO role.
    const identity = await authorizeUgoRequest({
      supabase: context.supabase,
      claims: context.jwtClaims,
      allowedClientIds: EDGE_CONFIG.allowedClientIds,
      issuer: AUTH_ISSUER,
      audience: UGO_MCP_AUTHENTICATED_AUDIENCE,
    });

    const serviceEnv = {
      UGO_MCP_SUPABASE_URL: EDGE_CONFIG.supabaseUrl,
      UGO_MCP_SUPABASE_PUBLISHABLE_KEY: EDGE_CONFIG.publishableKey,
      UGO_MCP_USER_ACCESS_TOKEN: token,
      UGO_MCP_EXPECTED_PROJECT_REF: UGO_MCP_TEST_PROJECT_REF,
      UGO_MCP_ALLOW_LOCAL: "false",
    };

    const handler = createMcpHandler(
      () => createUgoActionsServer({
        env: serviceEnv,
        fetchImpl: globalThis.fetch,
        // This delivery is deliberately read-only. A distributed confirmation
        // manager and its authorized remote store are required before writes
        // are exposed; there is never a process-local fallback.
        allowWrites: false,
        principal: {
          kind: "http",
          token,
          userId: identity.userId,
          sessionId: identity.sessionId,
          clientId: identity.clientId,
        },
        bindIdentity: (input: unknown) => bindUgoIdentity(input, identity),
      }),
      {
        onerror: (error: unknown) => {
          console.error("UGO MCP request failed", error instanceof Error ? error.message : "unknown");
        },
      },
    );
    return await handler.fetch(request);
  } catch (error) {
    return errorResponse(error);
  }
}

// Discovery is intentionally before the auth gate. Function-level verify_jwt=false
// lets that discovery through; withSupabase gates every MCP request and tool.
export default {
  fetch: pipeline(
    [
      withOAuthProtectedResource({
        resourceServer: RESOURCE_SERVER,
        authorizationServer: AUTH_ISSUER,
      }),
      withSupabase({
        auth: "user",
        issuer: AUTH_ISSUER,
        audience: UGO_MCP_AUTHENTICATED_AUDIENCE,
        env: EDGE_CONFIG.middlewareEnv,
      }),
    ],
    handleMcpRequest,
  ),
};
