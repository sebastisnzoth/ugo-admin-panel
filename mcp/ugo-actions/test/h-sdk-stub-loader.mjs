// Test-only module loader for H. It supplies synthetic SDK/zod exports so the
// local confirmation orchestration can be exercised without installing packages.
// It is not an MCP SDK compatibility test and performs no network I/O.
const sdkSource = `
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

export class McpServer {
  constructor(...args) {
    this._registeredTools = {};
    this.options = args[1];
  }
  registerTool(name, config, handler) {
    this._registeredTools[name] = { config, handler };
  }
  async close() {}
}

export function acceptedContent(responses, key) {
  const entry = responses?.[key];
  if (!entry || entry.action !== "accept" || entry.content?.confirm !== true) {
    throw new Error("invalid confirmation content");
  }
  return entry.content;
}

export function inputRequired({ inputRequests, requestState }) {
  return { resultType: "input_required", inputRequests, requestState };
}
inputRequired.elicit = config => ({ method: "elicitation/create", ...config });

export function inputResponse(responses, key) {
  const entry = responses?.[key];
  if (!entry) throw new Error("invalid response");
  return { kind: "elicit", action: entry.action, content: entry.content };
}

export function createRequestStateCodec({ key, ttlSeconds }) {
  const secret = Buffer.from(key);
  const sign = value => createHmac("sha256", secret).update(value).digest("base64url");
  return {
    async mint(payload) {
      const body = Buffer.from(JSON.stringify({
        payload,
        expiresAt: Date.now() + ttlSeconds * 1000,
      })).toString("base64url");
      return body + "." + sign(body);
    },
    async verify(state) {
      const parts = state.split(".");
      if (parts.length !== 2) throw new Error("invalid synthetic state");
      const [body, signature] = parts;
      const expected = sign(body);
      const actualBuffer = Buffer.from(signature);
      const expectedBuffer = Buffer.from(expected);
      if (actualBuffer.length !== expectedBuffer.length ||
          !timingSafeEqual(actualBuffer, expectedBuffer)) {
        throw new Error("invalid synthetic signature");
      }
      const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
      if (!decoded || decoded.expiresAt <= Date.now()) throw new Error("synthetic state expired");
      return decoded.payload;
    },
  };
}

export function getOAuthProtectedResourceMetadataUrl(url) {
  return new URL("/.well-known/oauth-protected-resource/api/mcp", url).toString();
}
export function oauthMetadataResponse() { return null; }

// Minimal HTTP adapter for H's local HTTP tests. It invokes the registered
// tool directly and does not implement or validate the real MCP protocol.
export function createMcpHandler(factory) {
  return {
    async fetch(request, { authInfo } = {}) {
      const server = factory({ authInfo });
      const body = await request.json();
      const tool = server._registeredTools[body?.params?.name];
      if (!tool) {
        return new Response(JSON.stringify({ error: "tool_not_found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      const result = await tool.handler(body?.params?.arguments ?? {}, { mcpReq: {} });
      return new Response(JSON.stringify({ result }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async close() {},
  };
}
`;

const stdioSource = `
export function serveStdio(factory) {
  globalThis.__ugoActionsStdioFactory = factory;
}
`;

const zodSource = `
const schema = new Proxy({}, { get: () => () => schema });
export const object = () => schema;
export const boolean = () => schema;
export const string = () => schema;
const enum_ = () => schema;
export { enum_ as enum };
export const literal = () => schema;
export const number = () => schema;
`;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "@modelcontextprotocol/server") {
    return {
      url: "data:text/javascript," + encodeURIComponent(sdkSource),
      shortCircuit: true,
    };
  }
  if (specifier === "@modelcontextprotocol/server/stdio") {
    return {
      url: "data:text/javascript," + encodeURIComponent(stdioSource),
      shortCircuit: true,
    };
  }
  if (specifier === "zod/v4") {
    return {
      url: "data:text/javascript," + encodeURIComponent(zodSource),
      shortCircuit: true,
    };
  }
  return nextResolve(specifier, context);
}
