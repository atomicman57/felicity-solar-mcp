import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 180_000,
    globalSetup: ["tests/setup/build.ts"],
    setupFiles: ["tests/setup/network.ts"],
  },
});
