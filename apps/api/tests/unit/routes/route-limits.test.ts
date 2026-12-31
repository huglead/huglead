import { expect, it, vi } from "vitest";

vi.stubEnv("E2E", "false");

// Loaded here, since a busy machine can need longer for all routes than a test may take.
const routes = await import("../../../src/routes/index.js");

it("loads every route outside E2E, where a rate limit without a binding stops the whole API", () => {
  expect(routes).toHaveProperty("healthRoute");
});
