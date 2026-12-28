import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  plainBio,
  profilesInBio,
  resolvedBio,
  siteInBio,
} from "../../../../src/engine/enrichment/bio.js";

const TARGETS: Record<string, string | null> = {
  "https://t.co/seven": "https://www.sevenhillshq.com/",
  "https://t.co/path": "https://orbit.example/about/?ref=x",
  "t.co/bare": "http://bare.example",
  "https://t.co/dead": null,
};

async function resolve(link: string): Promise<string | null> {
  return TARGETS[link] ?? null;
}

describe("resolvedBio", () => {
  it.each([
    {
      links: "one short link",
      bio: "Building https://t.co/seven We build products in parallel",
      expected: "Building sevenhillshq.com We build products in parallel",
    },
    {
      links: "several, one of them twice",
      bio: "https://t.co/seven, t.co/bare and https://t.co/path (https://t.co/seven)",
      expected: "sevenhillshq.com, bare.example and orbit.example/about/?ref=x (sevenhillshq.com)",
    },
    {
      links: "one that cannot be resolved",
      bio: "Founder https://t.co/dead of Orbit",
      expected: "Founder of Orbit",
    },
    { links: "nothing else", bio: "https://t.co/dead", expected: null },
    {
      links: "a full link",
      bio: "See http://www.Orbit.example/Team/.",
      expected: "See Orbit.example/Team.",
    },
    {
      links: "a word that only looks like one",
      bio: "Runs best.co/abc and wwwizard",
      expected: "Runs best.co/abc and wwwizard",
    },
    { links: "none", bio: "  Head of\n Ops\u200B at Orbit ", expected: "Head of Ops at Orbit" },
    { links: "no text", bio: null, expected: null },
  ])("writes a bio with $links as plain text", async ({ bio, expected }) => {
    await expect(resolvedBio(bio, resolve)).resolves.toBe(expected);
  });
});

describe("plainBio", () => {
  it("leaves no short link, protocol or www in whatever is put together", () => {
    const part = fc.constantFrom(
      "https://t.co/abc123",
      "t.co/xyz",
      "http://orbit.example/",
      "https://www.nova.example/a",
      "www.tern.example",
      "Founder",
      "at",
      ",",
    );

    fc.assert(
      fc.property(fc.array(part), (parts) => {
        const bio = plainBio(parts.join(" ")) ?? "";

        expect(bio).not.toMatch(/t\.co\/|https?:|www\./);
        expect(plainBio(bio) ?? "").toBe(bio);
      }),
    );
  });
});

describe("profilesInBio", () => {
  const LINKEDIN = { network: "linkedin", url: "https://linkedin.com/in/robin-orbit" };
  const X = { network: "x", url: "https://x.com/robin_orbit" };

  it.each([
    ["Studio owner. https://www.linkedin.com/in/Robin-Orbit/", [LINKEDIN]],
    ["(linkedin.com/in/robin-orbit), and x.com/robin_orbit.", [LINKEDIN, X]],
    ["Follow https://twitter.com/robin_orbit!", [X]],
    ["https://linkedin.com/in/robin-orbit?utm=bio", [LINKEDIN]],
    ["uk.linkedin.com/in/robin-orbit", [LINKEDIN]],
    ["Team page: linkedin.com/company/orbit", []],
    ["Write to robin@x.com/robin_orbit", []],
    ["notlinkedin.com/in/robin-orbit or best.x.com.example/robin", []],
    ["Runs xx.com/robin_orbit", []],
    ["https://x.com/home and https://x.com/i/lists/1", []],
    ["@robin_orbit on X, robin-orbit on LinkedIn", []],
    ["", []],
    [null, []],
  ])("reads the profiles that %j names, and guesses none", (bio, profiles) => {
    expect(profilesInBio(bio)).toEqual(profiles);
  });
});

describe("siteInBio", () => {
  it.each([
    ["Building orbit.example. Dad.", "orbit.example"],
    ["Founder @ https://www.Orbit.example/Team?utm_source=x", "orbit.example"],
    ["(orbit.example/pricing), nova.example", "orbit.example"],
    ["x.com/robin and github.com/robin, robin.orbit.example", "robin.orbit.example"],
    ["orbit.example/articles/affordable-invoices", "orbit.example"],
  ])("reads the first site that %j links", (bio, site) => {
    expect(siteInBio(bio)).toBe(site);
  });

  it.each<[string | null, string]>([
    ["https://nova.example/?ref=robin", "a referral link"],
    ["nova.example/?via=robin", "a link with their name in it"],
    ["nova.example/partner/robin", "a partner link"],
    ["nova.example/r?aff_id=7", "an affiliate link"],
    ["linkedin.com/in/robin-orbit", "a profile"],
    ["https://t.co/abc", "a short link that leads nowhere"],
    ["cal.com/robin", "a calendar"],
    ["robin@orbit.example", "an email address"],
    ["I write Node.js and Next.js", "the name of a library"],
    ["Fixed.Then I left", "a sentence without a space"],
    ["10.0.0.1 and localhost", "no public host"],
    ["xn--\u00FC.example", "no real host"],
    ["Coffee and invoices", "no link"],
    [null, "no bio"],
  ])("finds no site of theirs in %j, which is %s", (bio) => {
    expect(siteInBio(bio)).toBeNull();
  });

  it("looks past a link that is not usable", () => {
    expect(siteInBio("nova.example/?ref=robin, my own: orbit.example")).toBe("orbit.example");
  });
});
