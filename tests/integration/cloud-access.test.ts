import assert from "node:assert/strict";
import { test } from "vitest";

import { cloudFixture, origin } from "../helpers/cloud.js";

import { user, password } from "../helpers/vendor.js";

test("owner access, origin checks and anonymous data boundaries", { timeout: 120000 }, async () => {
  const f = await cloudFixture();
  const { call } = f;
  try {
    const loginBody = JSON.stringify({ username: user, password });
    const health = await call("/health");
    assert.equal(health.status, 200, await health.clone().text());
    assert.equal(
      ((await health.json()) as { exceptionsConfigured: boolean }).exceptionsConfigured,
      false,
    );
    const anonymous = (await (await call("/api/status")).json()) as {
      connected: boolean;
      plants: unknown[];
    };
    assert.equal(anonymous.connected, false);
    assert.deepEqual(anonymous.plants, []);
    assert.equal((await call("/api/dashboard")).status, 401);
    assert.equal((await call("/api/import", { method: "POST", body: "{}" })).status, 401);
    assert.equal((await call("/mcp")).status, 401);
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
  } finally {
    await f.dispose();
  }
});
