import { httpStatus } from "@huglead/shared/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { answerHtml, answerPage, clearPages } from "../../../helpers/pinned-pages.js";

vi.mock("node:dns/promises", () => ({
  lookup: async (hostname: string) => [
    { address: hostname === "private.example" ? "10.0.0.1" : "93.184.216.34", family: 4 },
  ],
}));

vi.mock("../../../../src/lib/web/pinned-agent.js", async (importActual) => ({
  ...(await importActual<typeof import("../../../../src/lib/web/pinned-agent.js")>()),
  createPinnedAgent: (await import("../../../helpers/pinned-pages.js")).createPageAgent,
}));

const { fetchPublicPage, firstRedirectOf } =
  await import("../../../../src/lib/web/public-fetch.js");

const TIMEOUT_MS = 1_000;
const HOME = "https://orbit.example/";
const LIMITS = { maxBytes: 100, signal: new AbortController().signal, timeoutMs: TIMEOUT_MS };

function answerRedirect(url: string, location: string | null): string[] {
  const headers = new Headers(location === null ? {} : { Location: location });
  return answerPage(url, () => new Response(null, { status: httpStatus.FOUND, headers }));
}

beforeEach(() => {
  clearPages();
});

describe("fetchPublicPage", () => {
  it.each(["text/html", "Text/HTML; charset=utf-8", "application/xhtml+xml"])(
    "reads a page served as %s",
    async (type) => {
      answerHtml(HOME, "<title>Orbit</title>", type);

      await expect(fetchPublicPage(HOME, LIMITS)).resolves.toEqual({
        ok: true,
        page: { html: "<title>Orbit</title>", url: new URL(HOME) },
      });
    },
  );

  it("reads only the start of a long page, and drops the rest of the answer", async () => {
    const cancelled = vi.fn();
    const chunk = new TextEncoder().encode("a".repeat(60));
    const body = () =>
      new ReadableStream<Uint8Array>({
        cancel: cancelled,
        pull: (controller) => controller.enqueue(chunk),
      });
    answerPage(HOME, () => new Response(body(), { headers: { "Content-Type": "text/html" } }));

    await expect(fetchPublicPage(HOME, LIMITS)).resolves.toMatchObject({
      page: { html: "a".repeat(LIMITS.maxBytes) },
    });
    expect(cancelled).toHaveBeenCalledOnce();
  });

  it.each([
    { from: HOME, to: "https://www.orbit.example/" },
    { from: "https://www.orbit.example/", to: HOME },
    { from: HOME, to: "/en" },
  ])("follows a redirect from $from to $to", async ({ from, to }) => {
    answerRedirect(from, to);
    answerHtml(new URL(to, from).href, "Hello");

    await expect(fetchPublicPage(from, LIMITS)).resolves.toMatchObject({
      page: { html: "Hello", url: new URL(to, from) },
    });
  });

  it("never opens another site that a page redirects to", async () => {
    const elsewhere = ["https://nova.example/", "https://shop.orbit.example/"].map((url) => {
      answerRedirect(HOME, url);
      return { requests: answerHtml(url, "Hello"), url };
    });

    for (const { requests, url } of elsewhere) {
      answerRedirect(HOME, url);
      await expect(fetchPublicPage(HOME, LIMITS)).resolves.toMatchObject({ ok: false });
      expect(requests).toEqual([]);
    }
  });

  it("gives up after three redirects", async () => {
    const hops = [1, 2, 3, 4].map((hop) => `${HOME}${String(hop)}`);
    hops.forEach((url, index) => answerRedirect(url, hops[index + 1] ?? HOME));
    const end = answerHtml(HOME, "Hello");

    await expect(fetchPublicPage(`${HOME}1`, LIMITS)).resolves.toMatchObject({ ok: false });
    expect(end).toEqual([]);
    await expect(fetchPublicPage(`${HOME}2`, LIMITS)).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ["is not HTML", () => answerHtml(HOME, "%PDF", "application/pdf")],
    ["has no type", () => answerPage(HOME, () => new Response(new Uint8Array([60, 97, 62])))],
    [
      "has no body",
      () =>
        answerPage(HOME, () => new Response(null, { headers: { "Content-Type": "text/html" } })),
    ],
    [
      "is gone",
      () => answerPage(HOME, () => new Response("Gone", { status: httpStatus.NOT_FOUND })),
    ],
    ["cannot be reached", () => clearPages()],
    ["redirects to nowhere", () => answerRedirect(HOME, null)],
  ])("refuses a page that %s", async (_case, answer) => {
    answer();
    await expect(fetchPublicPage(HOME, LIMITS)).resolves.toMatchObject({ ok: false });
  });

  it("opens no page on a private host", async () => {
    const requests = answerHtml("https://private.example/", "Hello");

    await expect(fetchPublicPage("https://private.example/", LIMITS)).resolves.toMatchObject({
      ok: false,
    });
    expect(requests).toEqual([]);
  });

  it("waits no longer for a page than it may, and not at all once the caller gave up", async () => {
    const never = () =>
      new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
    answerPage(HOME, () => new Response(never(), { headers: { "Content-Type": "text/html" } }));

    await expect(fetchPublicPage(HOME, { ...LIMITS, timeoutMs: 20 })).resolves.toMatchObject({
      ok: false,
    });
    await expect(
      fetchPublicPage(HOME, { ...LIMITS, signal: AbortSignal.timeout(20) }),
    ).resolves.toMatchObject({ ok: false });
  });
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
