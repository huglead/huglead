import { setupGuide } from "@huglead/shared/setup-guide";
import { describe, expect, it, vi } from "vitest";
import { restartInStage } from "../support/launch-stage";

vi.mock("../../src/env/client", () => ({
  clientEnv: { NEXT_PUBLIC_APP_URL: "https://leads.acme.example" },
}));

describe("GET /setup.md", () => {
  it.each(["beta", "paid"] as const)(
    "answers with the markdown of the %s stage, for five minutes",
    async (stage) => {
      restartInStage(stage);
      const { GET } = await import("../../src/app/setup.md/route");

      const response = GET();

      expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("public, max-age=300");
      await expect(response.text()).resolves.toBe(setupGuide(stage, "https://leads.acme.example"));
    },
  );
});
