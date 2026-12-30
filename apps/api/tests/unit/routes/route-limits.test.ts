import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("loads every route outside E2E, where a rate limit without a binding stops the whole API", async () => {
  vi.stubEnv("E2E", "false");

  await expect(import("../../../src/routes/index.js")).resolves.toBeDefined();
});
