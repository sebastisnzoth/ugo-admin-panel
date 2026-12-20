import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createReadOnlyStdioServer } from "./stdio.js";

serveStdio(() => createReadOnlyStdioServer());

console.error("UGO Actions MCP iniciado");
