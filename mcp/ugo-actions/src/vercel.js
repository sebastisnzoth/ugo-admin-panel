import {
  getUgoMcpCorsHeaders,
  getUgoMcpMetadata,
  handleUgoMcpRequest,
  UgoMcpHttpError,
} from "./http.js";

function headerValue(value) {
  return Array.isArray(value) ? value.join(", ") : value == null ? "" : String(value);
}

function requestUrl(req) {
  const host = headerValue(req.headers?.["x-forwarded-host"] || req.headers?.host).split(",")[0].trim();
  const protocol = headerValue(req.headers?.["x-forwarded-proto"] || "https").split(",")[0].trim() || "https";
  if (!host) throw new UgoMcpHttpError(400, "invalid_request", "Host requerido");
  const base = `${protocol}://${host}`;
  const url = new URL(req.url || "/api/mcp", base);
  // Vercel may pass the rewrite destination (/api/test?ugo_mcp=1) instead of
  // the public path. Keep the SDK request aligned with the advertised resource.
  const pathname = url.pathname.replace(/\/+$/, "");
  url.pathname = pathname.startsWith("/.well-known/") ? pathname : "/api/mcp";
  url.searchParams.delete("ugo_mcp");
  return url;
}

async function nodeBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === "string") return req.body;
    if (Buffer.isBuffer(req.body)) return req.body;
    return JSON.stringify(req.body);
  }
  if (req.method !== "POST") return undefined;
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

function webRequest(req, url, body) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers || {})) {
    const normalized = name.toLowerCase();
    if (["content-length", "connection", "transfer-encoding"].includes(normalized)) continue;
    headers.set(normalized, headerValue(value));
  }
  // The URL is built from the forwarded host; do not let a second Host header
  // create a DNS-rebinding ambiguity in the shared HTTP guard.
  headers.set("host", url.host);
  if (body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  return new Request(url, {
    method: req.method || "GET",
    headers,
    body: req.method === "POST" || req.method === "PUT" || req.method === "PATCH" ? body : undefined,
    redirect: "manual",
  });
}

async function sendResponse(res, response) {
  res.status(response.status);
  response.headers.forEach((value, name) => {
    if (["content-encoding", "transfer-encoding", "connection"].includes(name.toLowerCase())) return;
    res.setHeader(name, value);
  });
  const body = Buffer.from(await response.arrayBuffer());
  return res.send(body);
}

function errorResponse(res, error) {
  const status = error instanceof UgoMcpHttpError ? error.status : 500;
  const code = error instanceof UgoMcpHttpError ? error.code : "server_error";
  const message = error instanceof Error ? error.message : "MCP request failed";
  if (error instanceof UgoMcpHttpError) {
    for (const [name, value] of Object.entries(error.headers || {})) res.setHeader(name, value);
  }
  return res.status(status >= 400 && status < 600 ? status : 500).json({ error: code, error_description: message });
}

export function createVercelHandler({
  env = process.env,
  confirmationManager = null,
  fetchImpl = globalThis.fetch,
  verifyToken = null,
} = {}) {
  // The default export remains read-only/fail-closed. Deployments that opt in
  // to writes must inject one complete, shared manager through this factory;
  // no module-scope legacy manager is created implicitly.
  return async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const url = requestUrl(req);
    if ((req.method || "GET") === "GET" && url.pathname === "/api/mcp" && url.searchParams.get("metadata") === "1") {
      const metadataRequest = webRequest(req, url);
      getUgoMcpCorsHeaders(metadataRequest, env).forEach((value, name) => res.setHeader(name, value));
      return res.status(200).json(getUgoMcpMetadata(metadataRequest, env));
    }
    const body = await nodeBody(req);
    const request = webRequest(req, url, body);
    const response = await handleUgoMcpRequest(request, {
      env,
      confirmationManager,
      fetchImpl,
      verifyToken,
    });
    return await sendResponse(res, response);
  } catch (error) {
    return errorResponse(res, error);
  }
  };
}

function readOnlyEnvironment(env) {
  return {
    ...env,
    UGO_MCP_ALLOW_WRITES: "false",
    UGO_MCP_WRITE_CLIENT_IDS: "",
  };
}

// The default ChatGPT integration entrypoint is always read-only. The explicit
// factory above remains unchanged for deliberately separate legacy uses.
export function createReadOnlyVercelHandler({
  env = process.env,
  fetchImpl = globalThis.fetch,
  verifyToken = null,
} = {}) {
  return async function handler(req, res) {
    const readOnlyHandler = createVercelHandler({
      env: readOnlyEnvironment(env),
      confirmationManager: null,
      fetchImpl,
      verifyToken,
    });
    return readOnlyHandler(req, res);
  };
}

export default createReadOnlyVercelHandler();
export { requestUrl, webRequest };
