import { describe, expect, it, vi } from "vitest";
import { searchStartProblem } from "../../src/lib/search-start";

const { clientEnv } = vi.hoisted(() => ({
  clientEnv: { NEXT_PUBLIC_APP_URL: "https://huglead.com" },
}));

vi.mock("../../src/env/client", () => ({ clientEnv }));

describe("searchStartProblem", () => {
  it.each([
    [
      "lead_limit_reached",
      "You've used the beta's 500 leads, so Huglead can't look for more right now.",
    ],
    [
      "limit_reached",
      "We can't start another search for you right now. If that seems wrong, write to support@huglead.com.",
    ],
    ["not_allowed", "Your search didn't start. Try again."],
    ["not_ready", "Huglead is still reading your website. Try again in a minute."],
  ] as const)("says what to do when the start is refused as %s", (reason, problem) => {
    expect(searchStartProblem({ reason, status: "refused" })).toBe(problem);
  });

  it("has nothing to say about a search that started", () => {
    expect(searchStartProblem({ status: "started" })).toBeNull();
  });

  it("doesn't speak of the beta on a self-hosted installation", async () => {
    vi.resetModules();
    clientEnv.NEXT_PUBLIC_APP_URL = "https://leads.acme.example";
    const selfHosted = await import("../../src/lib/search-start");

    expect(selfHosted.searchStartProblem({ reason: "lead_limit_reached", status: "refused" })).toBe(
      "This account has reached 500 leads, so Huglead can't look for more right now.",
    );
  });
});
