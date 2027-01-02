import { httpStatus, time } from "@huglead/shared/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportError } from "../../src/lib/error-reporting";
import { formatStarCount, loadStarCount, starButtonLabel } from "../../src/lib/github-stars";

const STORE_KEY = "github-star-count";
const NOW = new Date("2027-01-02T12:00:00Z");
const KV_DOWN = new Error("KV is down");

const mocks = vi.hoisted(() => {
  const entries = new Map<string, string>();
  const serverEnv: { STAR_COUNT?: number } = {};
  const store = {
    get: (key: string) => Promise.resolve<unknown>(JSON.parse(entries.get(key) ?? "null")),
    put: (key: string, value: string) => {
      entries.set(key, value);
      return Promise.resolve();
    },
  };

  return { entries, env: { NEXT_INC_CACHE_KV: store }, serverEnv };
});

vi.mock("../../src/lib/error-reporting");
vi.mock("../../src/env/server", () => ({ serverEnv: mocks.serverEnv }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: mocks.env }) }));

const github = vi.fn<typeof fetch>();

function storeCount(count: number, ageMs: number): void {
  mocks.entries.set(STORE_KEY, JSON.stringify({ checkedAt: Date.now() - ageMs, count }));
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "warn").mockReturnValue();
  vi.stubGlobal("fetch", github);
  vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  github.mockReset();
  vi.mocked(reportError).mockReset();
  mocks.entries.clear();
  delete mocks.serverEnv.STAR_COUNT;
});

describe("loadStarCount on Workers", () => {
  it("serves the stored count without asking GitHub for a day", async () => {
    storeCount(7, time.ONE_DAY - 1);

    await expect(loadStarCount()).resolves.toBe(7);
    expect(github).not.toHaveBeenCalled();
  });

  it("asks GitHub once the count is a day old, then not again for a day", async () => {
    storeCount(7, time.ONE_DAY);
    github.mockResolvedValueOnce(Response.json({ full_name: "x", stargazers_count: 1234 }));

    await expect(loadStarCount()).resolves.toBe(1234);
    vi.setSystemTime(NOW.getTime() + time.ONE_DAY - 1);
    await expect(loadStarCount()).resolves.toBe(1234);

    expect(github).toHaveBeenCalledTimes(1);
    const [url, init] = github.mock.calls[0] ?? [];
    expect(url).toBe("https://api.github.com/repos/huglead/huglead");
    expect(new Headers(init?.headers).get("User-Agent")).toBe("huglead-web");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["a rate limit", () => Promise.resolve(new Response("{}", { status: httpStatus.FORBIDDEN }))],
    ["no connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["a body without a count", () => Promise.resolve(Response.json({ message: "Moved" }))],
    ["a count that is no count", () => Promise.resolve(Response.json({ stargazers_count: -1 }))],
    ["a body that is not JSON", () => Promise.resolve(new Response("<html>"))],
  ])("keeps the last good count through %s and asks again next time", async (_case, fail) => {
    storeCount(7, time.ONE_DAY);
    github.mockImplementationOnce(fail);

    await expect(loadStarCount()).resolves.toBe(7);

    github.mockResolvedValueOnce(Response.json({ stargazers_count: 8 }));
    await expect(loadStarCount()).resolves.toBe(8);
  });

  it("answers null when no count was ever known and GitHub refuses", async () => {
    github.mockResolvedValueOnce(new Response("{}", { status: httpStatus.FORBIDDEN }));

    await expect(loadStarCount()).resolves.toBeNull();
  });

  it("answers GitHub's count and reports it when the store cannot be read", async () => {
    vi.spyOn(mocks.env.NEXT_INC_CACHE_KV, "get").mockRejectedValueOnce(KV_DOWN);
    github.mockResolvedValueOnce(Response.json({ stargazers_count: 8 }));

    await expect(loadStarCount()).resolves.toBe(8);
    expect(vi.mocked(reportError).mock.calls[0]?.[0]).toBe(KV_DOWN);
  });

  it("answers null and leaves the stored count alone when neither can be read", async () => {
    storeCount(7, time.ONE_DAY);
    vi.spyOn(mocks.env.NEXT_INC_CACHE_KV, "get").mockRejectedValueOnce(KV_DOWN);
    github.mockResolvedValue(new Response("{}", { status: httpStatus.FORBIDDEN }));

    await expect(loadStarCount()).resolves.toBeNull();
    await expect(loadStarCount()).resolves.toBe(7);
  });

  it("answers GitHub's count and reports it when the store cannot be written", async () => {
    storeCount(7, time.ONE_DAY);
    vi.spyOn(mocks.env.NEXT_INC_CACHE_KV, "put").mockRejectedValueOnce(KV_DOWN);
    github.mockResolvedValueOnce(Response.json({ stargazers_count: 8 }));

    await expect(loadStarCount()).resolves.toBe(8);
    expect(vi.mocked(reportError).mock.calls[0]?.[0]).toBe(KV_DOWN);
  });
});

describe("loadStarCount in a build", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { userAgent: "Node.js" });
  });

  it("answers the count the deploy read, and null without one, never asking GitHub", async () => {
    await expect(loadStarCount()).resolves.toBeNull();

    mocks.serverEnv.STAR_COUNT = 7;

    await expect(loadStarCount()).resolves.toBe(7);
    expect(github).not.toHaveBeenCalled();
  });
});

describe("the star button's words", () => {
  it.each([
    [0, "0"],
    [999, "999"],
    [1000, "1k"],
    [1249, "1.2k"],
    [1299, "1.2k"],
    [12_345, "12k"],
    [1_200_000, "1.2m"],
  ])("writes %i as %s", (count, text) => {
    expect(formatStarCount(count)).toBe(text);
  });

  it("names the button, with the count when there is one", () => {
    expect(starButtonLabel(null)).toBe("Star Huglead on GitHub");
    expect(starButtonLabel(1)).toBe("Star Huglead on GitHub, 1 star");
    expect(starButtonLabel(1250)).toBe("Star Huglead on GitHub, 1.2k stars");
  });
});
