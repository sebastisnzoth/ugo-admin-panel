import { createUgoActionsServer, READ_ONLY_TOOL_NAMES } from "./server.js";

export function createReadOnlyStdioServer({
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  return createUgoActionsServer({
    env: {
      ...env,
      UGO_MCP_ALLOW_WRITES: "false",
      UGO_MCP_WRITE_CLIENT_IDS: "",
    },
    fetchImpl,
    allowWrites: false,
    allowedTools: READ_ONLY_TOOL_NAMES,
    confirmationManager: null,
  });
}
