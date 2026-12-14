import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { makeCloudSessionCache } from "../../src/storage/client-session.js";
import type { VendorData } from "../../src/domain/types.js";
import { FelicityClient } from "../../src/vendor/felicity-client.js";
import { fake } from "../helpers/fakes.js";

test("Vendor session survives a new client without plaintext persistence or another login", async () => {
  let record: import("../../src/storage/client-session.js").SessionRecord | null = null;
  const env = { SESSION_ENCRYPTION_KEY: "ab".repeat(32), FELICITY_USER: "fixture" };
  const cache = makeCloudSessionCache(
    env,
    () => record,
    (_, v) => (record = v),
  );
  const value = { token: "synthetic-session", expiry: Date.now() + 3600000 };
  await cache!.save(value);
  assert.ok(!JSON.stringify(record).includes(value.token));
  assert.deepEqual(await cache!.load(), value);
  const c = new FelicityClient({
    sessionCache: cache!,
    fetcher: fake<typeof fetch>(() => {
      throw Error("Unexpected login");
    }),
  });
  await c.authenticate();
  assert.equal(c.token, value.token);
  const wrong = makeCloudSessionCache(
    { ...env, FELICITY_USER: "other" },
    () => record,
    () => {},
  );
  assert.equal(await wrong!.load(), null);
  (record as unknown as import("../../src/storage/client-session.js").SessionRecord).ciphertext =
    "AAAA";
  assert.equal(await cache!.load(), null);
  await cache!.save(null);
  assert.equal(record, null);
  assert.equal(
    makeCloudSessionCache(
      {},
      () => null,
      () => {},
    ),
    null,
  );
});
test("Background provider rate limits return immediately without retries", async () => {
  let calls = 0;
  const c = new FelicityClient({
    retryRateLimits: false,
    fetcher: fake<typeof fetch>(async () => {
      calls++;
      return { ok: true, json: async () => ({ code: 429, message: "too many requests" }) };
    }),
  });
  c.token = "fixture";
  c.expiry = Date.now() + 3600000;
  await assert.rejects(c.request("/fixture"), /rejected request/);
  assert.equal(calls, 1);
});
test("Collection deadline cancels an in-flight request", async () => {
  const c = new FelicityClient({
    fetcher: fake<typeof fetch>(
      async (_: VendorData, options: { signal: AbortSignal }) =>
        new Promise((resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(options.signal.reason), {
            once: true,
          });
        }),
    ),
  });
  c.token = "fixture";
  c.expiry = Date.now() + 3600000;
  c.abortSignal = AbortSignal.timeout(50);
  const started = Date.now();
  await assert.rejects(c.request("/fixture"), { name: "TimeoutError" });
  assert.ok(Date.now() - started < 1000);
});
test("Chart authorization uses plant membership without fetching extra plant details", async () => {
  const c = new FelicityClient();
  c.plants = async () => ({ items: [{ id: "fixture" }], complete: true });
  c.plant = () => {
    throw Error("Redundant plant details");
  };
  c.request = fake<typeof c.request>(async () => ({}));
  await c.chart({ plantId: "fixture", date: "2026-10-27" });
  await assert.rejects(c.chart({ plantId: "other", date: "2026-10-27" }), /not accessible/);
});

test("Successful provider requests clear their timeout so it cannot keep the cloud object awake", async (t) => {
  const originalSet = globalThis.setTimeout,
    originalClear = globalThis.clearTimeout;
  const pending = new Set<ReturnType<typeof setTimeout>>();
  const setSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    fn: () => void,
    ms?: number,
  ) => {
    const id = originalSet(fn, ms);
    if (ms === 30000) pending.add(id);
    return id;
  }) as typeof setTimeout);
  const clearSpy = vi.spyOn(globalThis, "clearTimeout").mockImplementation((id) => {
    pending.delete(id as ReturnType<typeof setTimeout>);
    originalClear(id);
  });
  t.onTestFinished(() => {
    setSpy.mockRestore();
    clearSpy.mockRestore();
    for (const id of pending) originalClear(id);
  });
  const c = new FelicityClient({
    fetcher: fake<typeof fetch>(async () => ({
      ok: true,
      json: async () => ({ code: 200, data: { ok: true } }),
    })),
  });
  c.token = "fixture";
  c.expiry = Date.now() + 3600000;
  await c.request("/fixture");
  assert.equal(pending.size, 0);
});
