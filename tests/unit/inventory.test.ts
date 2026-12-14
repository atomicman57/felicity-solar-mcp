import { afterEach, expect, test, vi } from "vitest";
import { FelicityClient } from "../../src/vendor/felicity-client.js";
import { fake } from "../helpers/fakes.js";

afterEach(() => vi.restoreAllMocks());

test.each(["plants", "devices"] as const)(
  "%s skips incomplete inventory without logging values",
  async (kind) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = new FelicityClient();
    const valid =
      kind === "plants" ? { id: "synthetic" } : { deviceSn: "synthetic", deviceType: "OG" };
    const invalid =
      kind === "plants"
        ? [null, {}, { id: null, plantName: "private-value" }]
        : [
            null,
            {},
            { deviceSn: null, deviceType: "private-value" },
            { deviceSn: "private-value" },
            { deviceSn: "private-value", deviceType: null },
          ];
    client.request = fake<typeof client.request>(async () => ({ dataList: [...invalid, valid] }));
    expect(await client[kind]()).toEqual({ items: [valid], complete: true });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        event: "inventory_row_skipped",
        kind,
        skipped: invalid.length,
        fields: kind === "plants" ? ["id"] : ["deviceSn", "deviceType"],
      }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private-value");
  },
);

test("pagination counts skipped rows toward the vendor total", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const client = new FelicityClient();
  const request = vi
    .spyOn(client, "request")
    .mockResolvedValue({ dataList: Array(100).fill(null), total: 100 });
  expect(await client.plants()).toEqual({ items: [], complete: true });
  expect(request).toHaveBeenCalledTimes(1);
});

test("skipping a full page still fetches the remaining valid inventory", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const client = new FelicityClient();
  const request = vi
    .spyOn(client, "request")
    .mockResolvedValueOnce({ dataList: Array(100).fill({}), total: 101 })
    .mockResolvedValueOnce({ dataList: [{ id: 0 }], total: 101 });
  expect(await client.plants()).toEqual({ items: [{ id: 0 }], complete: true });
  expect(request).toHaveBeenCalledTimes(2);
});

test("present but malformed required fields still fail validation", async () => {
  const client = new FelicityClient();
  vi.spyOn(client, "request").mockResolvedValue({ dataList: [{ id: {} }] });
  await expect(client.plants()).rejects.toThrow("Unexpected Felicity plant response.");
});
