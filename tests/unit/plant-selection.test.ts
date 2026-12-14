import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const source = readFileSync(
  new URL("../../cloud/public/plant-selection.js", import.meta.url),
  "utf8",
);
const { selectPlant } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);
const plants = [{ id: "first" }, { id: "second" }];

test("plant selection prefers an accessible previous selection, then configuration", () => {
  expect(selectPlant(plants, "first", "second")).toBe("first");
  expect(selectPlant(plants, "unavailable", "second")).toBe("second");
});

test("unset or unavailable configuration falls back to the first plant", () => {
  expect(selectPlant(plants, "", undefined)).toBe("first");
  expect(selectPlant(plants, "", "unavailable")).toBe("first");
  expect(selectPlant([], "", "unavailable")).toBe("");
  expect(selectPlant([{ id: 0 }], "", "0")).toBe("0");
});
