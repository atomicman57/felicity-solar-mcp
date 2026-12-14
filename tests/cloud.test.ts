import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "vitest";
import type { VendorData } from "../src/domain/types.js";
import { D1KV } from "../src/storage/d1-kv.js";
import { fake } from "./helpers/fakes.js";
const origin = "https://solar.example.test";
const user = ["owner", "example.test"].join(String.fromCharCode(64)),
  password = "synthetic-fixture-password";
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Africa/Lagos" });
const vendorControls: { total: number; submissions: VendorData[] } = { total: 60, submissions: [] };
async function fakeVendor(req: Request) {
  const path = new URL(req.url).pathname;
  let data;
  if (path === "/userlogin") data = { token: "synthetic-vendor-token" };
  else if (path === "/plant/list_condition_plant")
    data = {
      dataList: [{ id: "test-plant", plantName: "Example house" }],
      total: 1,
    };
  else if (path === "/device/list_device_all_type")
    data = {
      dataList: [
        {
          deviceSn: "fixture-inverter",
          deviceType: "OG",
          plantId: "test-plant",
        },
      ],
      total: 1,
    };
  else if (path === "/plant/plantDetails") data = { id: "test-plant", timeZone: "UTC+01:00" };
  else if (path === "/device/get_device_snapshot")
    data = {
      dataTimeStr: stamp(),
      acRInVolt: "230",
      emsSoc: "60",
      pvTotalPower: "500",
      acTotalOutActPower: "200",
      acTtlInpower: "100",
      reportFreq: 300,
    };
  else if (
    [
      "/storageRealtimeData/list_storageRealtimeData_new",
      "/device/device_warring_list",
      "/device/warring/group",
    ].includes(path)
  )
    data = { dataList: [], total: 0 };
  else if (path === "/storageRealtimeData/display") data = [{ field: "acRInVolt", unit: "V" }];
  else if (path === "/deviceCommand/get_command_product_setting_config") {
    const fields = [
      "fieldName",
      "showNameEn",
      "editEnable",
      "showEnable",
      "dataHandlerType",
      "unit",
      "min",
      "max",
      "step",
      "groupId",
      "paramType",
      "useType",
    ];
    data = {
      mapping: Object.fromEntries(fields.map((f) => [f, f])),
      compressMetadataList: [
        {
          fieldName: "mccur",
          showNameEn: "Maximum charging current",
          editEnable: 1,
          showEnable: 1,
          dataHandlerType: 0,
          unit: "A",
          min: 10,
          max: 100,
          step: 10,
          groupId: 1,
          paramType: 0,
          useType: 1,
        },
        {
          fieldName: "maccurr",
          showNameEn: "Maximum grid charging current",
          editEnable: 1,
          showEnable: 1,
          dataHandlerType: 0,
          unit: "A",
          min: 0,
          max: 100,
          step: 10,
          groupId: 1,
          paramType: 0,
          useType: 1,
        },
      ],
    };
  } else if (path === "/productSettingPermissionConfig/get_product_setting_permission_config")
    data = [{ useType: 1, params: [{ name: "mccur" }, { name: "maccurr" }] }];
  else if (path === "/deviceCommand/get_command_setting_original_value")
    data = {
      mccur: vendorControls.total,
      maccurr: 20,
      timezone: "UTC+01:00",
      dateTime: new Date(Date.now() + 1000).toLocaleString("sv-SE", {
        timeZone: "Africa/Lagos",
      }),
    };
  else if (path === "/deviceCommand/create_setting_command") {
    const command = (await req.json()) as VendorData;
    vendorControls.submissions.push(command);
    vendorControls.total = command.deviceCommands[0]!.fieldValue;
    data = [{ id: "fixture-command-1" }];
  } else if (path === "/deviceCommand/get_device_command_status") data = { result: 1 };
  else if (path === "/device/get_energy_flow2") data = { gridPower: 100 };
  else if (path === "/storageRealtimeData/chart_storageRealtimeData_mate") {
    const b = (await req.json()) as VendorData;
    const series =
      b.chartScopeType === 3
        ? [{ field: "emsSoc", data: ["60", "60"] }]
        : b.field?.includes("acRInVolt")
          ? [{ field: "acRInVolt", data: ["230", "230"] }]
          : [{ field: "pvElectricity", data: ["500", "500"] }];
    data = {
      dataTime: ["00:00", "00:05"],
      storageMateDTOS: series,
      pvOutputKwh: 1,
    };
  } else return Response.json({ code: 404 }) as VendorData;
  return Response.json({ code: 200, data }) as VendorData;
}
test(
  "Workers OAuth, private data, cloud collector, native scopes and MCP protocol",
  { timeout: 120000 },
  async () => {
    const mf = new Miniflare(
      convertV4MiniflareOptions(
        fake<Parameters<typeof convertV4MiniflareOptions>[0]>({
          name: "main",
          modules: [
            { type: "ESModule", path: "local/cloud-build/worker.js" },
            ...readdirSync("local/cloud-build")
              .filter((f) => f.endsWith(".pem"))
              .map((f) => ({ type: "Text", path: "local/cloud-build/" + f })),
          ],
          modulesRoot: "local/cloud-build",
          compatibilityDate: "2026-10-12",
          compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
          bindings: {
            FELICITY_USER: user,
            FELICITY_PASS: password,
            PUBLIC_ORIGIN: origin,
          },
          d1Databases: ["MCP_STORAGE"],
          durableObjects: {
            SOLAR_STORE: { className: "SolarStore", useSQLite: true },
          },
          outboundService: fakeVendor,
          serviceBindings: {
            ASSETS: async () => new Response("Static dashboard"),
          },
        }),
      ),
    );
    const call = (path: string, options = {}) =>
      mf.dispatchFetch(origin + path, { redirect: "manual", ...options });
    try {
      const initialBindings = await mf.getBindings<import("../src/env.js").StorageEnv>();
      for (const sql of readFileSync("cloud/d1-schema.sql", "utf8")
        .split(";")
        .filter((s) => s.trim()))
        await initialBindings.MCP_STORAGE.prepare(sql).run();
      const health = await call("/health");
      assert.equal(health.status, 200, await health.text());
      const anonymous = (await (await call("/api/status")).json()) as VendorData;
      assert.equal(anonymous.connected, false);
      assert.deepEqual(anonymous.plants, []);
      assert.equal((await call("/api/dashboard")).status, 401);
      assert.equal((await call("/api/import", { method: "POST", body: "{}" })).status, 401);
      assert.equal((await call("/mcp")).status, 401);
      const loginBody = JSON.stringify({ username: user, password });
      assert.equal(
        (
          await call("/api/login", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: "https://evil.example",
            },
            body: loginBody,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await call("/api/login", {
            method: "POST",
            headers: { "Content-Type": "application/json", Origin: origin },
            body: JSON.stringify({ username: user, password: "wrong" }),
          })
        ).status,
        401,
      );
      const signedIn = await call("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: loginBody,
      });
      assert.equal(signedIn.status, 200);
      const ownerCookie = signedIn.headers.get("Set-Cookie")!.split(";")[0]!;
      const bindings = await mf.getBindings<import("../src/env.js").StorageEnv>();
      bindings.OAUTH_KV = new D1KV(bindings.MCP_STORAGE) as unknown as KVNamespace;
      await bindings.SOLAR_STORE.get(bindings.SOLAR_STORE.idFromName("owner")).fetch(
        "https://solar.internal/collect",
        { method: "POST" },
      );
      const dashboard = (await (
        await call("/api/dashboard", { headers: { Cookie: ownerCookie } })
      ).json()) as VendorData;
      assert.equal(dashboard.plant.name, "Example house");
      assert.equal(dashboard.current.gridOn, true);
      assert.equal(dashboard.inverterLoads[0]!.loadWatts, 200);
      assert.equal(dashboard.batteryRuntime.status, "unavailable");
      assert.equal(dashboard.batteryRuntime.hours, null);
      assert.equal(dashboard.batteryCharge.status, "unavailable");
      assert.equal(dashboard.batteryCharge.charging, false);
      const custom = (await (
        await call("/api/dashboard?start=2024-02-28&end=2024-03-01", {
          headers: { Cookie: ownerCookie },
        })
      ).json()) as VendorData;
      assert.equal(custom.range.start, "2024-02-28");
      assert.equal(custom.range.end, "2024-03-01");
      assert.equal(custom.days.length, 3);
      const importedGenerator = await call("/api/import", {
        method: "POST",
        headers: { Cookie: ownerCookie, Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({
          plantId: "test-plant",
          days: [
            {
              date: "2024-02-29",
              samples: [
                {
                  date: "2024-02-29",
                  time: "06:40",
                  minute: 400,
                  gridOn: false,
                  load: 0,
                  pv: 0,
                  grid: 0,
                  soc: 4,
                },
                {
                  date: "2024-02-29",
                  time: "06:45",
                  minute: 405,
                  gridOn: null,
                  load: 0,
                  pv: 0,
                  grid: 0,
                  soc: 3,
                },
                {
                  date: "2024-02-29",
                  time: "06:50",
                  minute: 410,
                  gridOn: false,
                  load: 0,
                  pv: 0,
                  grid: 0,
                  soc: 3,
                },
                {
                  date: "2024-02-29",
                  time: "06:55",
                  minute: 415,
                  gridOn: true,
                  load: 1500,
                  pv: 0,
                  grid: 1000,
                  soc: 3,
                },
                {
                  date: "2024-02-29",
                  time: "12:00",
                  minute: 720,
                  gridOn: true,
                  load: 1500,
                  pv: 500,
                  charge: 300,
                  grid: 1000,
                  soc: 30,
                },
              ],
            },
          ],
        }),
      });
      assert.equal(importedGenerator.status, 200);
      const generatorDay = (await (
        await call("/api/dashboard?start=2024-02-29&end=2024-02-29", {
          headers: { Cookie: ownerCookie },
        })
      ).json()) as VendorData;
      assert.equal(generatorDay.days[0]!.generatorHours, 15 / 60);
      assert.equal(generatorDay.days[0]!.generatorInferredHours, 5 / 60);
      assert.deepEqual(generatorDay.days[0]!.generatorWindows, [
        { start: 400, end: 415, inferredMinutes: 5 },
      ]);
      assert.equal(generatorDay.days[0]!.samples[1]!.generatorOn, true);
      assert.equal(generatorDay.days[0]!.samples[1]!.generatorInferred, true);
      const reversed = await call("/api/dashboard?start=2024-03-01&end=2024-02-28", {
        headers: { Cookie: ownerCookie },
      });
      assert.equal(reversed.status, 400);

      let authorizationFlow = 0;
      async function tokenFor(
        scopes: VendorData,
        redirect = "https://client.example.test/callback",
        browser = false,
        existingClientId = null,
      ) {
        const reg = existingClientId
          ? null
          : await call("/register", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                client_name: "Fixture client",
                redirect_uris: [redirect],
                grant_types: ["authorization_code", "refresh_token"],
                response_types: ["code"],
                token_endpoint_auth_method: "none",
              }),
            });
        if (reg) assert.equal(reg.status, 201);
        const { client_id } = existingClientId
            ? { client_id: existingClientId }
            : ((await reg!.json()) as VendorData),
          verifier = "fixture-verifier-abcdefghijklmnopqrstuvwxyz-1234567890",
          challenge = createHash("sha256").update(verifier).digest("base64url");
        const params = new URLSearchParams({
          response_type: "code",
          client_id,
          redirect_uri: redirect,
          scope: scopes.join(" "),
          state: "fixture-state",
          code_challenge: challenge,
          code_challenge_method: "S256",
          resource: origin,
        });
        const consent = await call("/authorize?" + params, {
          headers: { Cookie: ownerCookie },
        });
        assert.equal(consent.status, 200);
        assert.equal(consent.headers.get("Referrer-Policy"), "same-origin");
        const callbackUrl = new URL(redirect);
        const callbackSource = ["http:", "https:"].includes(callbackUrl.protocol)
          ? callbackUrl.origin
          : callbackUrl.protocol;
        const csp = consent.headers.get("Content-Security-Policy");
        assert.ok(csp!.includes(`form-action 'self' ${callbackSource};`));
        assert.ok(csp!.includes("default-src 'none'"));
        assert.ok(csp!.includes("frame-ancestors 'none'"));
        assert.ok(!csp!.includes("evil.example"));
        const unregistered = new URLSearchParams(params);
        unregistered.set("redirect_uri", "https://evil.example/callback");
        const rejected = await call("/authorize?" + unregistered, {
          headers: { Cookie: ownerCookie },
        });
        assert.equal(rejected.status, 400);
        assert.ok(
          !(rejected.headers.get("Content-Security-Policy") || "").includes("evil.example"),
        );
        const html = await consent.text();
        assert.ok(html.includes('name="decision" value="approve"'));
        assert.ok(!html.includes(password));
        const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1]!;
        assert.ok(handle);
        const consentCookie = consent.headers.get("Set-Cookie")!.split(";")[0]!;
        const form = new URLSearchParams({ handle, decision: "approve" });
        for (const scope of scopes) form.append("scope", scope);
        const allowed = await call("/authorize", {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: origin,
            // Independent clients in this integration fixture should not share
            // the same synthetic sign-in rate-limit bucket.
            "CF-Connecting-IP": `192.0.2.${++authorizationFlow}`,
            Cookie: ownerCookie + "; " + consentCookie,
            ...(browser ? { Accept: "text/html,application/xhtml+xml" } : {}),
          },
          body: form.toString(),
        });
        let callback;
        if (browser) {
          assert.equal(allowed.status, 200);
          assert.equal(allowed.headers.get("Location"), null);
          assert.equal(allowed.headers.get("Referrer-Policy"), "no-referrer");
          assert.ok(allowed.headers.get("Content-Type")!.startsWith("text/html"));
          assert.ok(allowed.headers.get("Content-Security-Policy")!.includes("default-src 'none'"));
          const handoff = await allowed.text();
          assert.ok(handoff.includes("Access approved"));
          assert.ok(!handoff.includes("<script"));
          assert.ok(!handoff.includes(password));
          const href = /id="oauth-continue" href="([^"]+)"/.exec(handoff)?.[1]!;
          assert.ok(href);
          callback = new URL(href.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))));
          assert.equal(callback.origin, new URL(redirect).origin);
          assert.equal(callback.pathname, new URL(redirect).pathname);
          const sessionCookie = allowed.headers
            .getSetCookie()
            .find((c) => c.startsWith("__Host-felicity-session="));
          assert.ok(sessionCookie);
          assert.equal(
            (
              await call("/api/dashboard", {
                headers: { Cookie: sessionCookie.split(";")[0]! },
              })
            ).status,
            200,
          );
        } else {
          assert.equal(allowed.status, 302);
          callback = new URL(allowed.headers.get("Location")!);
        }
        assert.equal(callback.searchParams.get("state"), "fixture-state");
        const exchange = new URLSearchParams({
          grant_type: "authorization_code",
          client_id,
          code: callback.searchParams.get("code")!,
          redirect_uri: redirect,
          code_verifier: verifier,
          resource: origin,
        });
        const tokens = await call("/oauth/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: exchange.toString(),
        });
        assert.equal(tokens.status, 200);
        return {
          ...((await tokens.json()) as VendorData),
          client_id,
          exchange: exchange.toString(),
        };
      }
      const tokens = await tokenFor(["solar:read", "offline_access"]);
      assert.ok(tokens.refresh_token);
      assert.equal(tokens.expires_in, 365 * 86400);
      async function assertPersistentGrant(tokenSet: VendorData) {
        const [, grantId] = tokenSet.refresh_token.split(":");
        const key = `grant:${user}:${grantId}`;
        const grant = await bindings.OAUTH_KV.get<{ expiresAt?: number }>(key, "json");
        assert.ok(grant, "refresh grant exists");
        assert.equal(grant.expiresAt, undefined, "no absolute or idle grant expiry");
        const grants = await bindings.OAUTH_KV.list({ prefix: key });
        assert.equal(
          grants.keys.find((k: VendorData) => k.name === key)?.expiration,
          undefined,
          "KV must not silently expire a persistent grant",
        );
        const clients = await bindings.OAUTH_KV.list({ prefix: `client:${tokenSet.client_id}` });
        assert.ok(clients.keys.length);
        assert.ok(
          clients.keys.every((k: VendorData) => k.expiration === undefined),
          "client registration must outlive renewable access tokens",
        );
      }
      await assertPersistentGrant(tokens);
      // Two ChatGPT apps share a client ID, callback and resource. Authorizing
      // Controls must leave the read-only app's access and refresh grant intact.
      const sibling = await tokenFor(
        ["solar:read", "solar:write", "offline_access"],
        "https://client.example.test/callback",
        false,
        tokens.client_id,
      );
      await assertPersistentGrant(tokens);
      await assertPersistentGrant(sibling);
      const c = new Client({ name: "cloud-protocol-test", version: "1" });
      const transport = new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
        requestInit: {
          headers: { Authorization: "Bearer " + tokens.access_token },
        },
        fetch: async (input, init) =>
          mf.dispatchFetch(String(input), init as Parameters<typeof mf.dispatchFetch>[1]).then(
            (r) =>
              new Response(r.body as unknown as ReadableStream, {
                status: r.status,
                statusText: r.statusText,
                headers: r.headers as unknown as Headers,
              }),
          ),
      });
      try {
        await c.connect(
          transport as import("@modelcontextprotocol/sdk/shared/transport.js").Transport,
        );
        const readTools = (await c.listTools()).tools;
        assert.equal(readTools.length, 16);
        assert.ok(readTools.some((t) => t.name === "get_inverter_settings"));
        assert.ok(!readTools.some((t) => t.name === "prepare_inverter_change"));
        assert.ok(
          !readTools.some((t) =>
            ["set_charging_current", "confirm_inverter_change"].includes(t.name),
          ),
        );
        const chargingResult = (await c.callTool({
          name: "get_battery_charging",
          arguments: { plantId: "test-plant" },
        })) as VendorData;
        assert.ok(!chargingResult.isError);
        assert.equal(JSON.parse(chargingResult.content[0]!.text).totalConfiguredChargingAmps, 60);
        const deniedPrepare = (await c.callTool({
          name: "prepare_inverter_change",
          arguments: {
            deviceSn: "fixture-inverter",
            setting: "max_charging_current",
            value: 50,
          },
        })) as VendorData;
        assert.equal(deniedPrepare.isError, true);
        assert.equal(vendorControls.submissions.length, 0);
        const r = (await c.callTool({
          name: "get_grid_status",
          arguments: { plantId: "test-plant" },
        })) as VendorData;
        assert.equal(r.isError, undefined);
        assert.equal(JSON.parse(r.content[0]!.text).gridOn, true);
        const plant = { plantId: "test-plant" },
          device = { deviceSn: "fixture-inverter" };
        for (const [name, args] of Object.entries({
          list_plants: {},
          get_plant: plant,
          list_devices: plant,
          get_device_snapshot: device,
          get_all_snapshots: plant,
          get_energy_flow: plant,
          get_chart: plant,
          get_history_rows: device,
          get_available_fields: device,
          get_inverter_settings: device,
          get_device_alarms: device,
          get_alarm_summary: plant,
          get_daily_analysis: plant,
          get_grid_patterns: {
            ...plant,
            startDate: stamp().slice(0, 10),
            endDate: stamp().slice(0, 10),
          },
        })) {
          const result: VendorData = (await c.callTool({ name, arguments: args })) as VendorData;
          assert.equal(result.isError, undefined, name + ": " + result.content?.[0]?.text);
        }
      } finally {
        await c.close();
      }
      assert.equal(
        (
          await call("/oauth/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: tokens.exchange,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await call("/mcp", {
            headers: { Authorization: "Bearer " + tokens.access_token },
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await call("/api/widget", {
            headers: { Authorization: "Bearer " + sibling.access_token },
          })
        ).status,
        200,
        "revoking one app must not revoke its sibling",
      );
      const widget = await tokenFor(
        ["widget:read", "offline_access"],
        "com.example.felicitysolar://oauth/callback",
      );
      const w = await call("/api/widget", {
        headers: { Authorization: "Bearer " + widget.access_token },
      });
      assert.equal(w.status, 200);
      const widgetData = (await w.json()) as VendorData;
      assert.ok(widgetData.supply);
      assert.equal(widgetData.supply.solarKw, 0.5);
      assert.equal(widgetData.supply.gridKw, 0.1);
      assert.equal(widgetData.supply.totalKw, 0.6);
      assert.equal(widgetData.gridOn, true);
      assert.equal(widgetData.loadWatts, 200);
      assert.equal(widgetData.batteryRuntime.status, "unavailable");
      assert.equal(widgetData.batteryRuntime.reservePercent, 1);
      assert.equal(widgetData.batteryCharge.status, "unavailable");
      assert.equal(widgetData.inverterLoads.length, 1);
      assert.equal(widgetData.inverterLoads[0]!.loadWatts, 200);
      assert.equal(
        (
          await call("/mcp", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + widget.access_token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/list",
            }),
          })
        ).status,
        403,
      );
      const browser = await tokenFor(
        ["solar:read", "solar:write", "offline_access"],
        "https://www.cursor.com/agents/mcp/oauth/callback",
        true,
      );
      assert.ok(browser.access_token);
      assert.equal(
        (
          await call("/api/widget", {
            headers: { Authorization: "Bearer " + browser.access_token },
          })
        ).status,
        200,
      );
      const writeClient = new Client({
        name: "cloud-control-test",
        version: "1",
      });
      await writeClient.connect(
        fake<import("@modelcontextprotocol/sdk/shared/transport.js").Transport>(
          new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
            requestInit: {
              headers: { Authorization: "Bearer " + browser.access_token },
            },
            fetch: async (input, init) =>
              mf.dispatchFetch(String(input), init as Parameters<typeof mf.dispatchFetch>[1]).then(
                (r) =>
                  new Response(r.body as unknown as ReadableStream, {
                    status: r.status,
                    statusText: r.statusText,
                    headers: r.headers as unknown as Headers,
                  }),
              ),
          }),
        ),
      );
      try {
        const writeTools = (await writeClient.listTools()).tools;
        assert.equal(writeTools.length, 20);
        for (const name of ["set_charging_current", "confirm_inverter_change"]) {
          const t = writeTools.find((t) => t.name === name);
          assert.equal(t!.annotations!.readOnlyHint, false);
          assert.equal(t!.annotations!.destructiveHint, true);
        }
        const preparedResult = (await writeClient.callTool({
          name: "prepare_inverter_change",
          arguments: {
            deviceSn: "fixture-inverter",
            setting: "max_charging_current",
            value: 50,
          },
        })) as VendorData;
        assert.equal(preparedResult.isError, undefined);
        const plan = JSON.parse(preparedResult.content[0]!.text);
        assert.equal(plan.before, 60);
        assert.equal(plan.value, 50);
        assert.equal(plan.state, "awaiting_owner_approval");
        assert.equal(vendorControls.submissions.length, 0);
        const review = new URL(plan.reviewUrl);
        assert.equal(review.origin, origin);
        const anonymousReview = await (await call(review.pathname + review.search)).text();
        assert.ok(anonymousReview.includes("Sign in as the owner"));
        assert.ok(!anonymousReview.includes("fixture-inverter"));
        const reviewed = await (
          await call(review.pathname + review.search, {
            headers: { Cookie: ownerCookie },
          })
        ).text();
        assert.ok(reviewed.includes("Maximum charging current"));
        assert.ok(reviewed.includes("60 A"));
        assert.ok(reviewed.includes("50 A"));
        assert.ok(reviewed.includes('name="confirmed"'));
        const apply = new URLSearchParams({
          id: plan.id,
          decision: "apply",
          confirmed: "yes",
        });
        const postReview = (headers: VendorData, body = apply.toString()) =>
          call("/controls/review", {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              ...headers,
            },
            body,
          });
        assert.equal(
          (
            await postReview({
              Origin: "https://evil.example",
              Cookie: ownerCookie,
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await postReview(
              { Origin: origin, Cookie: ownerCookie },
              new URLSearchParams({
                id: plan.id,
                decision: "apply",
              }).toString(),
            )
          ).status,
          400,
        );
        const noOwner = await postReview({
          Origin: origin,
          "CF-Connecting-IP": "198.51.100.72",
        });
        assert.equal(noOwner.status, 401);
        assert.equal(vendorControls.submissions.length, 0);
        const applied = await postReview({
          Origin: origin,
          Cookie: ownerCookie,
        });
        assert.equal(applied.status, 200);
        assert.ok((await applied.text()).includes("Command submitted"));
        assert.equal(vendorControls.submissions.length, 1);
        assert.equal(vendorControls.submissions[0]!.deviceCommands[0]!.fieldName, "mccur");
        assert.equal(vendorControls.submissions[0]!.deviceCommands[0]!.fieldValue, 50);
        const repeated = await postReview({
          Origin: origin,
          Cookie: ownerCookie,
        });
        assert.ok((await repeated.text()).includes("Change unavailable"));
        assert.equal(vendorControls.submissions.length, 1);
        const result: VendorData = (await writeClient.callTool({
          name: "get_inverter_change_status",
          arguments: { changeId: plan.id },
        })) as VendorData;
        assert.equal(result.isError, undefined);
        const status = JSON.parse(result.content[0]!.text);
        assert.equal(status.state, "verified");
        assert.equal(status.verified, true);
        assert.equal(status.readBack.value, 50);
        assert.equal(status.readBack.fresh, true);
        assert.equal(status.readBack.matches, true);
        const direct = (await writeClient.callTool({
          name: "set_charging_current",
          arguments: { deviceSn: "fixture-inverter", setting: "max_charging_current", value: 60 },
        })) as VendorData;
        assert.equal(direct.isError, undefined);
        const directPlan = JSON.parse(direct.content[0]!.text);
        assert.equal(directPlan.state, "submitted");
        assert.equal(vendorControls.submissions.length, 2);
        const preview = (await writeClient.callTool({
          name: "prepare_inverter_change",
          arguments: { deviceSn: "fixture-inverter", setting: "max_charging_current", value: 50 },
        })) as VendorData;
        const chatPlan = JSON.parse(preview.content[0]!.text);
        const confirmArgs = {
          changeId: chatPlan.id,
          deviceSn: chatPlan.deviceSn,
          setting: chatPlan.setting,
          before: chatPlan.before,
          value: chatPlan.value,
          confirmed: true,
        };
        const mismatch = (await writeClient.callTool({
          name: "confirm_inverter_change",
          arguments: { ...confirmArgs, value: 40 },
        })) as VendorData;
        assert.equal(mismatch.isError, true);
        assert.equal(vendorControls.submissions.length, 2);
        const confirmed = (await writeClient.callTool({
          name: "confirm_inverter_change",
          arguments: confirmArgs,
        })) as VendorData;
        assert.equal(confirmed.isError, undefined);
        assert.equal(JSON.parse(confirmed.content[0]!.text).state, "submitted");
        assert.equal(vendorControls.submissions.length, 3);
        const duplicate = (await writeClient.callTool({
          name: "confirm_inverter_change",
          arguments: confirmArgs,
        })) as VendorData;
        assert.equal(duplicate.isError, true);
        assert.equal(vendorControls.submissions.length, 3);
      } finally {
        await writeClient.close();
      }
      const refresh = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: widget.refresh_token,
        client_id: widget.client_id,
        resource: origin,
      });
      const escalation = new URLSearchParams(refresh);
      escalation.set("scope", "solar:write");
      assert.equal(
        (
          await call("/oauth/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: escalation.toString(),
          })
        ).status,
        400,
      );
      const refreshedResponse = await call("/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: refresh.toString(),
      });
      assert.equal(refreshedResponse.status, 200);
      const renewed = (await refreshedResponse.json()) as VendorData;
      assert.equal(renewed.expires_in, 365 * 86400);
      assert.ok(renewed.refresh_token);
      assert.notEqual(renewed.refresh_token, widget.refresh_token);
      await assertPersistentGrant({ ...renewed, client_id: widget.client_id });
      assert.equal(
        (
          await call("/api/widget", {
            headers: { Authorization: "Bearer " + renewed.access_token },
          })
        ).status,
        200,
        "rotated access token can read data",
      );
    } finally {
      await mf.dispose();
    }
  },
);
