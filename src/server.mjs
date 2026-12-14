#!/usr/bin/env node
// Compatibility entrypoint for existing local launch configurations; build first.
import { fileURLToPath } from "node:url";
import { start } from "../dist/node/server.js";
export { createServer } from "../dist/tools/control-tools.js";
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await start();
