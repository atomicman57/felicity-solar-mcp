import type { HistoryRecord } from "../domain/types.js";
export const dates = (n: number, end: string) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(end + "T12:00:00Z") - (n - i - 1) * 86400000).toISOString().slice(0, 10),
  );
export async function pack(d: unknown) {
  return new Uint8Array(
    await new Response(
      new Blob([JSON.stringify(d)]).stream().pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
}
export async function unpack(d: ArrayBuffer): Promise<HistoryRecord> {
  const value: unknown = JSON.parse(
    await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream("gzip"))).text(),
  );
  return value as HistoryRecord;
}
