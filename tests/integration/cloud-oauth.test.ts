import assert from "node:assert/strict";
import { test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { cloudFixture, origin } from "../helpers/cloud.js";
import { toolResult } from "../helpers/fakes.js";
import { vendorControls, stamp } from "../helpers/vendor.js";

test(
  "MCP read scopes, persistent grants, sibling apps and single-use exchange",
  { timeout: 120000 },
  async () => {
    const f = await cloudFixture();
    const { mf, call, tokenFor, assertPersistentGrant } = f;
    try {
      const tokens = await tokenFor(["solar:read", "offline_access"]);
      assert.ok(tokens.refresh_token);
      assert.equal(tokens.expires_in, 365 * 86400);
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
        const chargingResult = toolResult(
          await c.callTool({
            name: "get_battery_charging",
            arguments: { plantId: "test-plant" },
          }),
        );
        assert.ok(!chargingResult.isError);
        assert.equal(JSON.parse(chargingResult.content[0]!.text).totalConfiguredChargingAmps, 60);
        const deniedPrepare = toolResult(
          await c.callTool({
            name: "prepare_inverter_change",
            arguments: {
              deviceSn: "fixture-inverter",
              setting: "max_charging_current",
              value: 50,
            },
          }),
        );
        assert.equal(deniedPrepare.isError, true);
        assert.equal(vendorControls.submissions.length, 0);
        const r = toolResult(
          await c.callTool({
            name: "get_grid_status",
            arguments: { plantId: "test-plant" },
          }),
        );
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
          const result = toolResult(await c.callTool({ name, arguments: args }));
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
    } finally {
      await f.dispose();
    }
  },
);
