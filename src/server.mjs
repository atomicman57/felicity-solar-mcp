#!/usr/bin/env node
// Compatibility entrypoint for existing local launch configurations; build first.
import { fileURLToPath } from "node:url";
let server;
let tools;
try {
  server = await import("../dist/node/server.js");
  tools = await import("../dist/tools/control-tools.js");
} catch (error) {
  if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
  console.error("Felicity MCP build is missing; run npm run build:node.");
  process.exit(1);
}
export const createServer = tools.createServer;
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await server.start();
