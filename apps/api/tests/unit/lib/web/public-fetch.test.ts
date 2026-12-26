import { httpStatus } from "@huglead/shared/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerPage, clearPages } from "../../../helpers/pinned-pages.js";

vi.mock("node:dns/promises", () => ({
  lookup: async (hostname: string) => [
    { address: hostname === "private.example" ? "10.0.0.1" : "93.184.216.34", family: 4 },
  ],
}));

vi.mock("../../../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../../../helpers/pinned-pages.js")).createPageAgent,
}));

const { firstRedirectOf } = await import("../../../../src/lib/web/public-fetch.js");

const TIMEOUT_MS = 1_000;

function answerRedirect(url: string, location: string | null): string[] {
  const headers = new Headers(location === null ? {} : { Location: location });
  return answerPage(url, () => new Response(null, { status: httpStatus.FOUND, headers }));
}

beforeEach(() => {
  clearPages();
});

describe("firstRedirectOf", () => {
  it("names where a link leads, without going there", async () => {
    const next = answerRedirect("https://orbit.example/", "https://elsewhere.example/");
    answerRedirect("https://t.co/abc", "https://orbit.example/");

    await expect(firstRedirectOf("https://t.co/abc", TIMEOUT_MS)).resolves.toBe(
      "https://orbit.example/",
    );
    expect(next).toEqual([]);
  });

  it.each([
    ["no address is given", () => answerRedirect("https://t.co/abc", null)],
    ["the page answers itself", () => answerPage("https://t.co/abc", () => new Response("Hello"))],
  ])("names nothing when %s", async (_case, answer) => {
    answer();
    await expect(firstRedirectOf("https://t.co/abc", TIMEOUT_MS)).resolves.toBeNull();
  });

  it("asks no private host", async () => {
    const requests = answerRedirect("https://private.example/", "https://orbit.example/");

    await expect(firstRedirectOf("https://private.example/", TIMEOUT_MS)).resolves.toBeNull();
    expect(requests).toEqual([]);
  });
});
