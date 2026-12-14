import assert from "node:assert/strict";
import { test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { cloudFixture, origin } from "../helpers/cloud.js";
import { fake, toolResult } from "../helpers/fakes.js";
import { vendorControls } from "../helpers/vendor.js";

test(
  "owner review, hardware submission and exact confirmation contract",
  { timeout: 120000 },
  async () => {
    const f = await cloudFixture();
    const { mf, call, ownerCookie, tokenFor } = f;
    try {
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
        const preparedResult = toolResult(
          await writeClient.callTool({
            name: "prepare_inverter_change",
            arguments: {
              deviceSn: "fixture-inverter",
              setting: "max_charging_current",
              value: 50,
            },
          }),
        );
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
        const postReview = (headers: Record<string, string>, body = apply.toString()) =>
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
        const result = toolResult(
          await writeClient.callTool({
            name: "get_inverter_change_status",
            arguments: { changeId: plan.id },
          }),
        );
        assert.equal(result.isError, undefined);
        const status = JSON.parse(result.content[0]!.text);
        assert.equal(status.state, "verified");
        assert.equal(status.verified, true);
        assert.equal(status.readBack.value, 50);
        assert.equal(status.readBack.fresh, true);
        assert.equal(status.readBack.matches, true);
        const direct = toolResult(
          await writeClient.callTool({
            name: "set_charging_current",
            arguments: { deviceSn: "fixture-inverter", setting: "max_charging_current", value: 60 },
          }),
        );
        assert.equal(direct.isError, undefined);
        const directPlan = JSON.parse(direct.content[0]!.text);
        assert.equal(directPlan.state, "submitted");
        assert.equal(vendorControls.submissions.length, 2);
        const preview = toolResult(
          await writeClient.callTool({
            name: "prepare_inverter_change",
            arguments: { deviceSn: "fixture-inverter", setting: "max_charging_current", value: 50 },
          }),
        );
        const chatPlan = JSON.parse(preview.content[0]!.text);
        const confirmArgs = {
          changeId: chatPlan.id,
          deviceSn: chatPlan.deviceSn,
          setting: chatPlan.setting,
          before: chatPlan.before,
          value: chatPlan.value,
          confirmed: true,
        };
        const mismatch = toolResult(
          await writeClient.callTool({
            name: "confirm_inverter_change",
            arguments: { ...confirmArgs, value: 40 },
          }),
        );
        assert.equal(mismatch.isError, true);
        assert.equal(vendorControls.submissions.length, 2);
        const confirmed = toolResult(
          await writeClient.callTool({
            name: "confirm_inverter_change",
            arguments: confirmArgs,
          }),
        );
        assert.equal(confirmed.isError, undefined);
        assert.equal(JSON.parse(confirmed.content[0]!.text).state, "submitted");
        assert.equal(vendorControls.submissions.length, 3);
        const duplicate = toolResult(
          await writeClient.callTool({
            name: "confirm_inverter_change",
            arguments: confirmArgs,
          }),
        );
        assert.equal(duplicate.isError, true);
        assert.equal(vendorControls.submissions.length, 3);
      } finally {
        await writeClient.close();
      }
    } finally {
      await f.dispose();
    }
  },
);
