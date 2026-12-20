import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createUgoActionsServer, READ_ONLY_TOOL_NAMES } from "./server.js";

serveStdio(() => createUgoActionsServer({
  env: {
    ...process.env,
    UGO_MCP_ALLOW_WRITES: "false",
    UGO_MCP_WRITE_CLIENT_IDS: "",
  },
  allowWrites: false,
  allowedTools: READ_ONLY_TOOL_NAMES,
  confirmationManager: null,
}));

console.error("UGO Actions MCP iniciado");
