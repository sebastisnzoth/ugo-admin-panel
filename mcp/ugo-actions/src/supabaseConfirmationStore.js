import {
  ConfirmationStoreError,
  NULL_ETAG,
  StorePreconditionError,
  StoreTimeoutError,
  StoreUnavailableError,
} from "./confirmationStore.js";
import {
  assertSupabaseRequestUrl,
  parseSupabaseDestination,
} from "./runtimeConfig.js";

// v1 uses HMAC-SHA256 base64url tags and opaque, random ETags. Keep these
// checks strict: a remote adapter must never accept an arbitrary path or key.
const TAG_RE = /^[A-Za-z0-9_-]{43}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ETAG_RE = /^v1:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_TOKEN_BYTES = 8_192;

/** Canonical wire form shared with the v1 SQL proposal: lower-case UUID hex. */
function normalizeEtag(etag) {
  if (etag === NULL_ETAG) return NULL_ETAG;
  if (typeof etag !== "string") throw new TypeError("invalid Supabase confirmation ETag");
  const normalized = etag.toLowerCase();
  if (!ETAG_RE.test(normalized)) throw new TypeError("invalid Supabase confirmation ETag");
  return normalized;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function assertOperationKey(key) {
  if (typeof key !== "string" || !TAG_RE.test(key)) {
    throw new TypeError("invalid Supabase confirmation operationKey");
  }
}

function assertEtag(etag) {
  return normalizeEtag(etag);
}

function assertWriteProof(context) {
  if (typeof context?.writeProof !== "string" || !TAG_RE.test(context.writeProof)) {
    throw new TypeError("a manager-derived Supabase confirmation writeProof is required");
  }
  return context.writeProof;
}

function assertPublishableKey(value) {
  if (typeof value !== "string" || !value || /service_role/i.test(value) || /^sb_secret_/i.test(value)) {
    throw new TypeError("a non-privileged Supabase publishable key is required");
  }
  const parts = value.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload?.role === "service_role") {
        throw new TypeError("service_role is not allowed");
      }
    } catch (error) {
      if (error instanceof TypeError) throw error;
      // Opaque publishable keys are valid. Only a well-formed JWT is inspected.
    }
  }
  return value;
}

function assertAuthContext(context) {
  const principal = context?.principal;
  if (!isObject(principal) || principal.kind !== "http" ||
      typeof principal.token !== "string" || !principal.token ||
      principal.token.length > MAX_TOKEN_BYTES || /\s/.test(principal.token) ||
      typeof principal.userId !== "string" || !UUID_RE.test(principal.userId) ||
      typeof principal.sessionId !== "string" || !UUID_RE.test(principal.sessionId) ||
      typeof principal.clientId !== "string" || !UUID_RE.test(principal.clientId) ||
      typeof context?.principalTag !== "string" || !TAG_RE.test(context.principalTag)) {
    throw new ConfirmationStoreError(
      "confirmation_principal_required",
      "a verified HTTP principal and principalTag are required for Supabase confirmation storage"
    );
  }
  return { principal, principalTag: context.principalTag };
}

function invalidResponse(write) {
  return new StoreUnavailableError("invalid Supabase confirmation store response", {
    ambiguous: write,
  });
}

function snapshotFrom(payload) {
  if (!isObject(payload) || !hasOwn(payload, "value") ||
      typeof payload.etag !== "string" || !payload.etag) {
    throw invalidResponse(false);
  }
  let etag;
  try {
    etag = normalizeEtag(payload.etag);
  } catch {
    throw invalidResponse(false);
  }
  const value = payload.value;
  if (value !== null && !isObject(value)) throw invalidResponse(false);
  if ((value === null) !== (etag === NULL_ETAG)) {
    throw invalidResponse(false);
  }
  return { value, etag };
}

function successfulSnapshot(payload, write) {
  if (!isObject(payload) || payload.ok !== true ||
      Object.keys(payload).some(key => !["ok", "value", "etag"].includes(key))) {
    throw invalidResponse(write);
  }
  try {
    return snapshotFrom(payload);
  } catch (error) {
    if (error instanceof StoreUnavailableError) throw invalidResponse(write);
    throw error;
  }
}

function writeSnapshot(payload) {
  if (isObject(payload) && payload.ok === false) {
    if (payload.reason !== "precondition_failed" ||
        Object.keys(payload).some(key => !["ok", "reason", "current"].includes(key))) {
      throw invalidResponse(true);
    }
    let current;
    try {
      current = snapshotFrom(payload.current);
    } catch {
      throw invalidResponse(true);
    }
    throw new StorePreconditionError(current);
  }
  return successfulSnapshot(payload, true);
}

/**
 * Supabase TEST adapter for the async ConfirmationStore contract.
 *
 * It calls only the two dedicated RPCs in the proposed SQL. The user JWT is
 * used solely as the Authorization header; it is never put in the RPC body or
 * persisted. The SQL function derives auth.uid()/auth.jwt() again and checks
 * owner, session, client and principalTag before reading or writing.
 *
 * This adapter is intentionally not a fallback for local/stdio mutations.
 * Every operation needs a verified HTTP principal in the manager context.
 */
export function createSupabaseConfirmationStore({
  config,
  fetchImpl = globalThis.fetch,
  requestTimeoutMs = 10_000,
} = {}) {
  if (!isObject(config) || typeof fetchImpl !== "function" ||
      !Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new TypeError("valid Supabase config, fetch and timeout are required");
  }
  const destination = parseSupabaseDestination(
    config.supabaseUrl,
    config.expectedProjectRef || config.projectRef,
    { allowLocal: config.local === true }
  );
  const publishableKey = assertPublishableKey(config.publishableKey);
  const rpcUrl = name => {
    const url = new URL(`${destination.supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/${name}`);
    assertSupabaseRequestUrl(url.toString(), destination);
    return url;
  };

  async function rpc(name, body, context, { write = false } = {}) {
    const auth = assertAuthContext(context);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const response = await fetchImpl(rpcUrl(name), {
        method: "POST",
        redirect: "error",
        headers: {
          accept: "application/json",
          apikey: publishableKey,
          authorization: `Bearer ${auth.principal.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ...body,
          p_principal_tag: auth.principalTag,
          p_user_id: auth.principal.userId,
          p_session_id: auth.principal.sessionId,
          p_client_id: auth.principal.clientId,
        }),
        signal: controller.signal,
      });
      if (!response?.ok) {
        throw new StoreUnavailableError(
          `Supabase confirmation RPC returned HTTP ${Number(response?.status) || 502}`,
          { ambiguous: write }
        );
      }
      try {
        return await response.json();
      } catch {
        throw invalidResponse(write);
      }
    } catch (error) {
      if (error instanceof ConfirmationStoreError) throw error;
      if (controller.signal.aborted) {
        throw new StoreTimeoutError("Supabase confirmation store request timed out");
      }
      throw new StoreUnavailableError("Supabase confirmation store request failed", {
        ambiguous: write,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    requiresPrincipalContext: true,

    async get(operationKey, context) {
      assertOperationKey(operationKey);
      const payload = await rpc(
        "ugo_mcp_confirmation_get_v1",
        { p_operation_key: operationKey },
        context
      );
      return successfulSnapshot(payload, false);
    },

    async compareAndPut(operationKey, expectedEtag, value, context) {
      assertOperationKey(operationKey);
      const normalizedEtag = assertEtag(expectedEtag);
      assertAuthContext(context);
      const writeProof = assertWriteProof(context);
      if (!isObject(value) || value.operationKey !== operationKey ||
          value.principalTag !== context?.principalTag) {
        throw new TypeError("invalid Supabase confirmation record binding");
      }
      // JSON.stringify also rejects cycles and non-JSON values before network I/O.
      JSON.stringify(value);
      const payload = await rpc(
        "ugo_mcp_confirmation_compare_and_put_v1",
        {
          p_operation_key: operationKey,
          p_expected_etag: normalizedEtag,
          p_value: value,
          p_write_proof: writeProof,
        },
        context,
        { write: true }
      );
      return writeSnapshot(payload);
    },
  };
}
