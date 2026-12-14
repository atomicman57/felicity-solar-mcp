import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { expect, test } from "vitest";
import { fake } from "../helpers/fakes.js";
import { fakeVendor, user, password } from "../helpers/vendor.js";
import { legacyOAuth, legacyRow } from "../helpers/legacy-oauth.js";

const origin = "https://solar.example.test";
const date = "2024-02-29";
test("base-format storage and recorded Worker MCP/vendor replay", async () => {
  const bundle = process.env.LEGACY_WORKER_BUNDLE || "local/cloud-build";
  const requests: { path: string; body: unknown }[] = [];
  const mf = new Miniflare(
    convertV4MiniflareOptions(
      fake<Parameters<typeof convertV4MiniflareOptions>[0]>({
        name: "legacy",
        unsafeInspectDurableObjects: true,
        modules: [
          { type: "ESModule", path: bundle + "/worker.js" },
          ...readdirSync(bundle)
            .filter((f) => f.endsWith(".pem"))
            .map((f) => ({ type: "Text", path: bundle + "/" + f })),
        ],
        modulesRoot: bundle,
        compatibilityDate: "2026-10-12",
        compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
        bindings: { FELICITY_USER: user, FELICITY_PASS: password, PUBLIC_ORIGIN: origin },
        d1Databases: ["MCP_STORAGE"],
        durableObjects: { SOLAR_STORE: { className: "SolarStore", useSQLite: true } },
        outboundService: async (req: Request) => {
          requests.push({
            path: new URL(req.url).pathname + new URL(req.url).search,
            body: req.method === "GET" ? null : await req.clone().json(),
          });
          return fakeVendor(req);
        },
        serviceBindings: { ASSETS: async () => new Response("Fake dashboard") },
      }),
    ),
  );
  try {
    const db = (await mf.getBindings<{ MCP_STORAGE: D1Database }>()).MCP_STORAGE;
    for (const sql of readFileSync("cloud/d1-schema.sql", "utf8")
      .split(";")
      .filter((s) => s.trim()))
      await db.prepare(sql).run();
    const tokens = await legacyOAuth(
      db,
      user,
      { userId: user },
      ["solar:read", "solar:write", "offline_access"],
      origin,
    );
    const cookie = "synthetic-legacy-cookie";
    await legacyRow(db, "session:" + createHash("sha256").update(cookie).digest("hex"), user);
    // Bootstrap only the schema, then insert the exact base SQL row formats.
    const ns = await mf.getDurableObjectNamespace("SOLAR_STORE");
    await ns.get(ns.idFromName("owner")).fetch("https://internal/status");
    const storage = await mf.unsafeGetDurableObjectStorage("legacy", "SolarStore", {
      name: "owner",
    });
    const state: Record<string, unknown> = {
      plants: { items: [{ id: "test-plant", plantName: "Example house" }], complete: true },
      devices: {
        items: [
          {
            deviceSn: "fixture-inverter",
            deviceType: "OG",
            deviceModel: "Fixture",
            plantId: "test-plant",
          },
        ],
        complete: true,
      },
      inventoryAt: Date.now(),
    };
    for (const [key, value] of Object.entries(state))
      await storage.exec("INSERT OR REPLACE INTO state VALUES(?,?)", key, JSON.stringify(value));
    const samples = [0, 5, 10].map((minute) => ({
      date,
      time: `00:${String(minute).padStart(2, "0")}`,
      minute,
      pv: 500,
      charge: 0,
      discharge: 0,
      load: 200,
      grid: 100,
      soc: 60,
      voltage: 230,
      gridOn: true,
    }));
    await storage.exec(
      "INSERT OR REPLACE INTO daily VALUES(?,?,?)",
      "test-plant",
      date,
      gzipSync(JSON.stringify({ date, samples, pvKwh: 1 })),
    );
    await mf.unsafeEvictDurableObject("legacy", "SolarStore", { name: "owner" });
    const dashboard = await mf.dispatchFetch(origin + `/api/dashboard?start=${date}&end=${date}`, {
      headers: { Cookie: "__Host-felicity-session=" + cookie },
    });
    expect(dashboard.status).toBe(200);
    const dashboardBody = (await dashboard.json()) as { days: { date: string }[] };
    expect(dashboardBody.days[0]!.date).toBe(date);
    const rpc = async (name: string, args: unknown, token = tokens.access) => {
      const response = await mf.dispatchFetch(origin + "/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { result: import("../helpers/fakes.js").ToolResult };
      expect(body.result.isError, name + ": " + JSON.stringify(body.result)).toBeUndefined();
      return JSON.parse(body.result.content[0]!.text);
    };
    const daily = await rpc("get_daily_analysis", {
      plantId: "test-plant",
      date,
      includeSamples: true,
    });
    const patterns = await rpc("get_grid_patterns", {
      plantId: "test-plant",
      startDate: date,
      endDate: date,
      includeSamples: false,
    });
    expect(daily.samples).toHaveLength(3);
    expect(patterns.days[0].samples).toBeUndefined();
    const plants = await rpc("list_plants", {});
    const flow = await rpc("get_energy_flow", { plantId: "test-plant" });
    const prepare = await rpc("prepare_inverter_change", {
      deviceSn: "fixture-inverter",
      setting: "max_charging_current",
      value: 70,
    });
    expect(prepare.reviewUrl).toBe(origin + "/controls/review?id=" + prepare.id);
    expect(prepare.next).toContain("explicit confirmation");
    const refreshed = await mf.dispatchFetch(origin + "/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: tokens.clientId,
        refresh_token: tokens.refresh,
        resource: origin,
      }),
    });
    expect(refreshed.status).toBe(200);
    const refreshedBody = (await refreshed.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(refreshedBody.refresh_token).toBeTruthy();
    expect(
      await rpc(
        "get_daily_analysis",
        { plantId: "test-plant", date, includeSamples: true },
        refreshedBody.access_token,
      ),
    ).toEqual(daily);
    // Time-dependent health/prediction fields and random control IDs are normalized;
    // archived analysis, Worker-specific instructions and vendor requests are recorded.
    const replay = {
      daily,
      patterns: { days: patterns.days, warning: patterns.warning },
      plants,
      flow,
      prepare: {
        setting: prepare.setting,
        before: prepare.before,
        value: prepare.value,
        state: prepare.state,
        requiresOwnerReview: prepare.requiresOwnerReview,
        reviewUrl: prepare.reviewUrl.replace(prepare.id, "<id>"),
        next: prepare.next,
      },
      vendorRequests: requests.map(({ path, body }) => {
        if (path === "/userlogin") return { path, body: "<synthetic RSA login>" };
        if (body && typeof body === "object" && "currentDateStr" in body)
          return { path, body: { ...body, currentDateStr: "<device-local-time>" } };
        return { path, body };
      }),
    };
    const fixture = "tests/fixtures/worker-replay.json";
    if (process.env.RECORD_LEGACY_WORKER === "1")
      writeFileSync(fixture, JSON.stringify(replay, null, 2) + "\n");
    expect(replay).toEqual(JSON.parse(readFileSync(fixture, "utf8")));
  } finally {
    await mf.dispose();
  }
});
