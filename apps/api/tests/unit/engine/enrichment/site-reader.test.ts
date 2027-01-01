import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generalInboxIn,
  isTheirSite,
  linkedInIn,
  personalEmailIn,
} from "../../../../src/engine/enrichment/own-site.js";
import { cpuTimeMs } from "../../../helpers/cpu-time.js";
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

const { readSite } = await import("../../../../src/engine/enrichment/site-reader.js");

const HOME = "https://orbit.example/";

function linkTo(...addresses: string[]): string {
  return addresses.map((address) => `<a href="${address}">Link</a>`).join(" ");
}

beforeEach(() => {
  clearPages();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("readSite", () => {
  it("gives back the title, links, addresses and which of the asked words appear", async () => {
    answerHtml(
      HOME,
      `<title>Orbit</title><p>Made by Róbin  ORBIT.</p>
       <a href="https://x.com/robin_orbit">X</a> <a href="/about">About</a>
       <a href="https://[broken">Old</a> <a href="tel:+351210000000">Call</a>`,
    );
    answerHtml(`${HOME}about`, "Write to robin@orbit.example");

    await expect(readSite("orbit.example", ["Robin Orbit", "Kim Comet"])).resolves.toEqual({
      emails: ["robin@orbit.example"],
      links: ["https://x.com/robin_orbit", `${HOME}about`],
      shown: new Set(["Robin Orbit"]),
      texts: [expect.stringContaining("Made by"), "Write to robin@orbit.example"],
      title: "Orbit",
    });
  });

  it("opens at most three more pages, that say who is behind the site, on the same host", async () => {
    const wanted = ["about-us", "contact", "team"].map((path) =>
      answerHtml(`${HOME}${path}`, path === "contact" ? "hello@orbit.example" : "Hello"),
    );
    const others = [
      `${HOME}pricing`,
      `${HOME}privacy`,
      "https://nova.example/about",
      "https://blog.orbit.example/team",
    ].map((url) => answerHtml(url, "elsewhere@orbit.example"));
    const home = answerHtml(
      HOME,
      linkTo(
        "/",
        "/pricing",
        "/privacy",
        "https://nova.example/about",
        "https://blog.orbit.example/team",
        "/team#robin",
        "https://www.orbit.example/contact?a=1",
        "/about-us",
        "/about-us/",
      ),
    );

    await expect(readSite("orbit.example", [])).resolves.toMatchObject({
      emails: ["hello@orbit.example"],
    });
    expect(home).toHaveLength(1);
    expect(wanted.map((requests) => requests.length)).toEqual([1, 1, 1]);
    expect(others.flat()).toEqual([]);
  });

  it("stays on the host when a link has two slashes", async () => {
    const elsewhere = [
      answerHtml("https://evil.example/about", "hello@orbit.example"),
      answerHtml("https://contact/", "hello@orbit.example"),
    ];
    const about = answerHtml(`${HOME}evil.example/about`, "Nothing");
    const contact = answerHtml(`${HOME}contact`, "robin@orbit.example");
    answerHtml(HOME, linkTo(`${HOME}/evil.example/about`, `${HOME}/contact`));

    await expect(readSite("orbit.example", [])).resolves.toMatchObject({
      emails: ["robin@orbit.example"],
    });
    expect([about, contact].map((requests) => requests.length)).toEqual([1, 1]);
    expect(elsewhere.flat()).toEqual([]);
  });

  it("takes no address of the platform that a page stands on", async () => {
    answerHtml("https://robin.substack.com/", "support@substack.com robin@robin.substack.com");

    await expect(readSite("robin.substack.com", [])).resolves.toMatchObject({
      emails: ["robin@robin.substack.com"],
    });
  });

  it("goes on with a page less when one of them cannot be read", async () => {
    answerHtml(HOME, linkTo("/about", "/contact", "/team"));
    answerPage(`${HOME}about`, () => new Response(null, { status: httpStatus.NOT_FOUND }));
    answerHtml(`${HOME}contact`, "hello@orbit.example");

    await expect(readSite("orbit.example", [])).resolves.toMatchObject({
      emails: ["hello@orbit.example"],
    });
  });

  it.each([
    { html: "robin@orbit.example", where: "its text", expected: ["robin@orbit.example"] },
    {
      html: "robin@mail.orbit.example.",
      where: "a subdomain",
      expected: ["robin@mail.orbit.example"],
    },
    { html: "ROBIN@Orbit.example", where: "capitals", expected: ["robin@orbit.example"] },
    {
      html: '<a href="mailto:robin%40orbit.example?subject=Hi">Mail</a>',
      where: "a link",
      expected: ["robin@orbit.example"],
    },
    {
      html: '<a href="MAILTO:robin.orbit@gmail.com">Mail</a>',
      where: "a link to a mailbox provider",
      expected: ["robin.orbit@gmail.com"],
    },
    { html: "robin.orbit@gmail.com", where: "the text, at a mailbox provider", expected: [] },
    { html: "press@nova.example", where: "the text, at another company", expected: [] },
    {
      html: '<a href="mailto:press@nova.example">Mail</a>',
      where: "a link to another company",
      expected: [],
    },
    { html: '<a href="mailto:robin@[orbit">Mail</a>', where: "a broken link", expected: [] },
    { html: "robin@orbit..example, a@b", where: "no real address", expected: [] },
    {
      html: "robin@orbit.example and robin@orbit.example",
      where: "two places",
      expected: ["robin@orbit.example"],
    },
  ])("reads the addresses in $where", async ({ expected, html }) => {
    answerHtml(HOME, html);
    await expect(readSite("orbit.example", [])).resolves.toMatchObject({ emails: expected });
  });

  it.each([
    ["cannot be reached", "orbit.example", () => clearPages()],
    ["is not HTML", "orbit.example", () => answerHtml(HOME, "{}", "application/json")],
    ["is on a private host", "private.example", () => answerHtml("https://private.example/", "Hi")],
  ])("reads nothing on a site that %s", async (_case, domain, answer) => {
    answer();
    await expect(readSite(domain, [])).resolves.toBeNull();
  });

  it("takes no more than 20 seconds for a whole site, and keeps what it has read", async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    const never = () =>
      new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
    answerHtml(HOME, `hello@orbit.example ${linkTo("/about", "/contact", "/team")}`);

    for (const path of ["about", "contact", "team"]) {
      answerPage(
        `${HOME}${path}`,
        () => new Response(never(), { headers: { "Content-Type": "text/html" } }),
      );
    }

    const site = readSite("orbit.example", []);
    await vi.advanceTimersByTimeAsync(20 * time.ONE_SECOND);

    await expect(site).resolves.toMatchObject({ emails: ["hello@orbit.example"] });
  });
});

describe("a page made to be slow", () => {
  const PAGE_LENGTH = 1024 * 1024;
  const ROBIN = {
    bio: "Building Nova",
    companies: ["Nova"],
    handle: "robin_orbit",
    name: { first: "Robin", last: "Vega" },
    profileUrl: "https://x.com/robin_orbit",
  };
  const PIECES = [
    ...Array.from(" \n\u00A0\u0301aA1-_.,:|+@<>/?%&'\"("),
    ...["a.", "a-", "a@", "a@a.", "a@a.co ", "robin@orbit.example ", "Robin ", "Inc ", "GmbH & "],
    ...["&#", "&amp;", "<a ", "<!--", "<script>", "</script", "</a>", "</title>", "href="],
    ...[
      'data-cfemail="',
      '<a href="/about',
      '<a href="mailto:',
      '<a href="//linkedin.com/in/robin-',
    ],
  ];

  async function readAndJudge(html: string): Promise<number> {
    clearPages();
    answerHtml(HOME, html);
    const startedAt = cpuTimeMs();
    const site = await readSite("orbit.example", ["Robin Vega"]);

    if (site !== null) {
      isTheirSite("orbit.example", site, ROBIN);
      personalEmailIn(site, ROBIN);
      generalInboxIn(site);
      linkedInIn(site, ROBIN, () => false);
    }

    return cpuTimeMs() - startedAt;
  }

  it("is read and judged in a few seconds, whatever it repeats", async () => {
    const pieces = fc.array(fc.constantFrom(...PIECES), { maxLength: 4, minLength: 1 });

    await fc.assert(
      fc.asyncProperty(pieces, fc.boolean(), async (repeated, isTitle) => {
        const piece = repeated.join("");
        const text = `Orbit${piece.repeat(PAGE_LENGTH / piece.length)}Nova`;
        const took = await readAndJudge(isTitle ? `<title>${text}` : text);

        expect(took).toBeLessThan(4 * time.ONE_SECOND);
      }),
      {
        examples: [true, false].flatMap((isTitle) =>
          PIECES.map((piece): [string[], boolean] => [[piece], isTitle]),
        ),
        numRuns: 150,
      },
    );
  }, 300_000);
});
