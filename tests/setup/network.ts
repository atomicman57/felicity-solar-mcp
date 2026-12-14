import { vi } from "vitest";
// Tests inject vendor fetchers or Miniflare outboundService; never call a live API.
vi.stubGlobal("fetch", () => {
  throw new Error("Live network disabled in tests");
});
