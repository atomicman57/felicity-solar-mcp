import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "vitest";

test("built stdio entry logs in with the packaged PEM and completes a real MCP tool call", async () => {
  rmSync("dist", { recursive: true, force: true });
  execFileSync("npm", ["run", "build:node"], { stdio: "pipe" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      "--import",
      new URL("../helpers/node-vendor.mjs", import.meta.url).pathname,
      "dist/node/server.js",
    ],
    env: {
      FELICITY_USER: "synthetic-owner",
      FELICITY_PASS: "synthetic-password",
      PATH: process.env.PATH ?? "",
    },
    stderr: "pipe",
  });
  let diagnostics = "";
  transport.stderr?.on("data", (data) => {
    diagnostics += String(data);
  });
  const client = new Client({ name: "built-entry-test", version: "1" });
  try {
    await client.connect(transport);
    const catalog = await client.listTools();
    expect(catalog.tools).toHaveLength(18);
    expect(diagnostics).toContain('"exceptionsConfigured":false');
    expect(diagnostics).not.toContain("synthetic-password");
    expect(catalog.tools.map((tool) => tool.name)).toContain("list_plants");
    const result = await client.callTool({ name: "list_plants", arguments: {} });
    expect(result.isError).toBeUndefined();
    expect(JSON.stringify(result)).toContain("built-entry-plant");
  } finally {
    await client.close();
  }
});
test("compat launcher explains how to build when dist is absent", () => {
  const dir = mkdtempSync(join(tmpdir(), "solar-launcher-"));
  try {
    copyFileSync("src/server.mjs", join(dir, "server.mjs"));
    const result = spawnSync(process.execPath, [join(dir, "server.mjs")], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("run npm run build:node");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
