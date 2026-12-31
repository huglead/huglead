import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { brandFactsOf, logoUrlsOf } from "../../../../src/engine/enrichment/brand-facts.js";
import type { Brand } from "../../../../src/engine/profile/competitors.js";
import { sizeRange } from "../../../../src/engine/targeting/company-facts.js";

type Logo = Brand["logos"][number];
type Logos = Parameters<typeof logoUrlsOf>[0];
type Details = Parameters<typeof brandFactsOf>[0];

const NO_LOGOS: Logos = { favicon: null, icon: null, logo: null, logos: [] };
const NOTHING_KNOWN: Details = {
  address: null,
  description: null,
  employees: null,
  industries: [],
  socials: null,
};
const NO_FACTS = {
  country: null,
  description: null,
  industry: null,
  linkedinUrl: null,
  location: null,
  size: null,
  xUrl: null,
};

function image(name: string, width: number | null = 64, height: number | null = 64) {
  return { height, url: `https://media.brand.dev/${name}`, width };
}

function logo(name: string, details: Partial<Logo> = {}): Logo {
  return { ...image(name), mode: "light", type: "icon", ...details };
}

function namesOf(logos: Partial<Logos>): string[] {
  return logoUrlsOf({ ...NO_LOGOS, ...logos }).map((url) => url.slice(url.lastIndexOf("/") + 1));
}

describe("logoUrlsOf", () => {
  it("prefers icons for a light page, then the favicon, then a compact logo", () => {
    const logos = [
      logo("logo-2.png", { type: "logo" }),
      logo("icon-2.png", { mode: "has_opaque_background" }),
    ];
    const all = {
      favicon: image("favicon.png"),
      icon: { light: image("icon.png") },
      logo: { light: image("logo.png") },
      logos,
    };

    expect(namesOf(all)).toEqual(["icon.png", "icon-2.png", "favicon.png"]);
    expect(namesOf({ ...all, icon: { light: null } })).toEqual([
      "icon-2.png",
      "favicon.png",
      "logo.png",
    ]);
    expect(namesOf({ logo: all.logo, logos })).toEqual(["icon-2.png", "logo.png", "logo-2.png"]);
  });

  it.each<[string, Partial<Logos>]>([
    ["made for a dark page", { logos: [logo("white.png", { mode: "dark" })] }],
    ["an SVG", { icon: { light: image("icon.svg") } }],
    ["an SVG with a query", { favicon: image("icon.SVG?v=2") }],
    ["too narrow", { favicon: image("small.png", 31, 64) }],
    ["too low", { favicon: image("small.png", 64, 16) }],
    ["a wide wordmark", { logo: { light: image("wide.png", 97, 64) } }],
    ["a wordmark of unknown size", { logos: [logo("w.png", { height: null, type: "logo" })] }],
    [
      "a photo of the website",
      {
        logo: { light: image("photo.webp", 683, 512) },
        logos: [
          { ...image("photo.webp", 683, 512), mode: "has_opaque_background", type: "logo" },
          { ...image("tall.webp", 512, 683), mode: "has_opaque_background", type: "logo" },
        ],
      },
    ],
    ["no address", { favicon: { ...image(""), url: "not an address" } }],
  ])("leaves out a picture that is %s", (_case, logos) => {
    expect(namesOf(logos)).toEqual([]);
  });

  it.each([
    [64, 64],
    [600, 500],
    [500, 600],
  ])("takes a nearly square wordmark with a background of its own, %d by %d", (width, height) => {
    const wordmark = { ...image("logo.png", width, height), type: "logo" as const };
    expect(namesOf({ logos: [{ ...wordmark, mode: "has_opaque_background" }] })).toEqual([
      "logo.png",
    ]);
  });

  it("takes pictures at the limits, icons of unknown size, and each address once", () => {
    expect(
      namesOf({
        favicon: image("icon.png", null, null),
        icon: { light: image("icon.png", 32, 32) },
        logo: { light: image("logo.png", 96, 64) },
      }),
    ).toEqual(["icon.png", "logo.png"]);
  });

  it("only ever names the brand's own pictures, at most three, never an SVG or a dark one", () => {
    const anyLogo = fc.record({
      height: fc.option(fc.nat(200)),
      mode: fc.constantFrom("dark" as const, "has_opaque_background" as const, "light" as const),
      type: fc.constantFrom("icon" as const, "logo" as const),
      url: fc
        .tuple(fc.nat(20), fc.constantFrom("png", "svg", "webp"))
        .map(([id, extension]) => `https://media.brand.dev/${String(id)}.${extension}`),
      width: fc.option(fc.nat(200)),
    });

    fc.assert(
      fc.property(fc.array(anyLogo), fc.option(anyLogo), (logos, favicon) => {
        const urls = logoUrlsOf({ ...NO_LOGOS, favicon, logos });
        const allowed = [
          ...logos.filter(({ mode }) => mode !== "dark"),
          ...(favicon ? [favicon] : []),
        ];

        expect(urls.length).toBeLessThanOrEqual(3);
        expect(new Set(urls).size).toBe(urls.length);
        expect(urls.filter((url) => url.endsWith(".svg"))).toEqual([]);
        expect(urls.every((url) => allowed.some((shown) => shown.url === url))).toBe(true);
      }),
    );
  });
});

describe("brandFactsOf", () => {
  it("takes what the brand says, cleaned, with addresses in one form", () => {
    expect(
      brandFactsOf({
        address: { city: "Lisbon", country: "Portugal", country_code: "PT", region: "Lisbon" },
        description: "Invented\u200B tools for small teams",
        employees: { count: 23, max: 50, min: 11 },
        industries: [{ industry: "Software" }, { industry: "Finance" }],
        socials: {
          linkedin: "https://www.linkedin.com/company/Orbit/",
          x: "https://twitter.com/Orbit",
        },
      }),
    ).toEqual({
      country: "PT",
      description: "Invented tools for small teams",
      industry: "Software",
      linkedinUrl: "https://linkedin.com/company/orbit",
      location: "Lisbon, Portugal",
      size: "11-50",
      xUrl: "https://x.com/orbit",
    });
  });

  it("leaves empty what the brand does not say", () => {
    expect(brandFactsOf(NOTHING_KNOWN)).toEqual(NO_FACTS);
    expect(
      brandFactsOf({
        address: { city: null, country: null, country_code: null, region: null },
        description: " ",
        employees: { count: null, max: null, min: null },
        industries: [{ industry: "" }],
        socials: { linkedin: "https://linkedin.com/in/robin", x: "https://x.com/home/likes" },
      }),
    ).toEqual(NO_FACTS);
  });

  it("cuts a long description after a sentence, or after a word when one sentence is too long", () => {
    const descriptionOf = (description: string) =>
      brandFactsOf({ ...NOTHING_KNOWN, description }).description;
    const sentence = "Orbit sells invented tools to small teams.";
    const text = (length: number) => Array.from({ length }, () => sentence).join(" ");

    expect(descriptionOf(text(12))).toBe(text(12));
    expect(descriptionOf(text(40))).toBe(text(23));
    expect(descriptionOf(`${text(1)}\n\n${"tools ".repeat(300)}`)).toBe(sentence);
    expect(descriptionOf("tools ".repeat(300))).toBe(`${"tools ".repeat(166).trim()}\u2026`);
  });

  it.each([
    [{ count: 23, max: 50, min: 11 }, "11-50", { max: 50, min: 11 }],
    [{ count: null, max: null, min: 10_001 }, "10001+", { max: Infinity, min: 10_001 }],
    [{ count: 42, max: null, min: null }, "42", { max: 42, min: 42 }],
  ])("writes %o as the size %s, which targeting reads", (employees, size, range) => {
    expect(brandFactsOf({ ...NOTHING_KNOWN, employees }).size).toBe(size);
    expect(sizeRange(size)).toEqual(range);
  });

  it.each([
    ["US", "United States", "US"],
    [null, "United States", "US"],
    ["AQ-X", "Atlantis", "Atlantis"],
  ])("keeps the country %s, %s as %s", (country_code, country, stored) => {
    const address = { city: null, country, country_code, region: null };
    expect(brandFactsOf({ ...NOTHING_KNOWN, address })).toMatchObject({
      country: stored,
      location: country,
    });
  });
});
