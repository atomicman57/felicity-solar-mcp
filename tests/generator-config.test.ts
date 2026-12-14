import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "vitest";
import { fake } from "./helpers/fakes.js";

test("Worker variables supply no-utility-day exceptions with an empty default", async () => {
  for (const configured of [undefined, "plant-demo-1:2026-10-20,plant-demo-2:2026-10-21"]) {
    const mf = new Miniflare(
      convertV4MiniflareOptions(
        fake<Parameters<typeof convertV4MiniflareOptions>[0]>({
          modulesRoot: resolve("."),
          modules: [
            {
              type: "ESModule",
              path: resolve("tests/no-utility-worker.mjs"),
              contents: `import { getNoUtilityDays } from "../src/generator.mjs";
                export default { fetch() { return Response.json([...getNoUtilityDays()]); } };`,
            },
            { type: "ESModule", path: resolve("src/generator.mjs") },
          ],
          compatibilityDate: "2026-10-12",
          compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
          bindings: configured ? { FELICITY_NO_UTILITY_DAYS: configured } : {},
          outboundService: () => {
            throw new Error("Live network disabled in tests");
          },
        }),
      ),
    );
    try {
      const response = await mf.dispatchFetch("https://solar.example.test");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), configured ? configured.split(",") : []);
    } finally {
      await mf.dispose();
    }
  }
});
