import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replay, type Profile } from "../scripts/contract/replay.mjs";
import { createServer } from "../src/tools/control-tools.js";
const baseline = JSON.parse(
  readFileSync(new URL("./fixtures/mcp-contract.json", import.meta.url), "utf8"),
) as Profile[];
describe("v0.1.0 wire contract recorded before the TypeScript rewrite", async () => {
  const current = await replay(createServer);
  for (const [index, expected] of baseline.entries()) {
    it(`${expected.profile}: identical names, schemas, descriptions, order and annotations`, () => {
      expect(current[index]?.tools).toStrictEqual(expected.tools);
    });
    for (const [i, call] of expected.calls.entries())
      it(`${expected.profile}: behavior and provider requests, case ${i + 1}`, () => {
        expect(current[index]?.calls[i]).toStrictEqual(call);
      });
  }
});
