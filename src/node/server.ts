#!/usr/bin/env node
import { logFailure } from "../lib/logging.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { localControls } from "../node/local-controls.js";
import { createServer } from "../tools/server.js";
export { createServer } from "../tools/server.js";
import { readConfig } from "../config.js";
import { FelicityClient } from "../vendor/felicity-client.js";
export async function start(): Promise<void> {
  const config = readConfig(process.env);
  console.error(
    JSON.stringify({ event: "mcp_starting", exceptionsConfigured: config.exceptionsConfigured }),
  );
  const client = new FelicityClient(config);
  if (process.argv.includes("--http")) {
    const port = config.port;
    http
      .createServer(async (req, res) => {
        if (
          !["127.0.0.1:" + port, "localhost:" + port].includes(req.headers.host ?? "") ||
          req.headers.origin
        ) {
          res.writeHead(403);
          res.end();
          return;
        }
        if (req.url !== "/mcp" || req.method !== "POST") {
          res.writeHead(404);
          res.end();
          return;
        }
        const server = createServer(client, {}, localControls(), config);
        const transport = new StreamableHTTPServerTransport({
          enableJsonResponse: true,
        });
        try {
          await server.connect(
            transport as import("@modelcontextprotocol/sdk/shared/transport.js").Transport,
          );
          await transport.handleRequest(req, res);
          res.on("close", () => {
            void transport.close();
            void server.close();
          });
        } catch (error) {
          logFailure("mcp_request_failed", error);
          if (!res.headersSent) res.writeHead(500);
          res.end();
        }
      })
      .listen(port, "127.0.0.1", () =>
        console.error(JSON.stringify({ event: "mcp_listening", transport: "http", port })),
      );
  } else
    await createServer(client, {}, localControls(), config).connect(new StdioServerTransport());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await start();
