import { describe, expect, it, vi } from "vitest";
import { setupPrompt } from "../../src/lib/setup-prompt";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_APP_URL: "https://leads.acme.example" },
}));

describe("setupPrompt", () => {
  it("is one sentence that points an agent at the installation's own guide", () => {
    expect(setupPrompt()).toBe(
      "Set up Huglead for me: read https://leads.acme.example/setup.md and follow it.",
    );
  });

  it("names the organization when there is more than one to choose from", () => {
    expect(setupPrompt({ name: "Fern & Co", slug: "fern-and-co" })).toBe(
      "Set up Fern & Co (fern-and-co) on Huglead for me: read https://leads.acme.example/setup.md and follow it.",
    );
  });
});
