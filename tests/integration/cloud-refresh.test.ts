import assert from "node:assert/strict";
import { test } from "vitest";

import { cloudFixture, origin, type Tokens } from "../helpers/cloud.js";

test("refresh token rotation and scope escalation denial", { timeout: 120000 }, async () => {
  const f = await cloudFixture();
  const { call, tokenFor, assertPersistentGrant } = f;
  try {
    const widget = await tokenFor(
      ["widget:read", "offline_access"],
      "com.example.felicitysolar://oauth/callback",
    );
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
    const renewed = (await refreshedResponse.json()) as Tokens;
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
    await f.dispose();
  }
});
