import type { Company } from "@huglead/db";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { companiesOf } from "../../../src/engine/enrichment/company.js";
import type { TitledLead } from "../../../src/engine/lead-facts.js";
import { companyDetailsOf, profilesOf } from "../../../src/engine/lead-links.js";
import { newPerson, NO_CONTACT } from "../../helpers/people.js";

const { mockListByKeys } = vi.hoisted(() => ({ mockListByKeys: vi.fn() }));

vi.mock("@huglead/db", async (importActual) => ({
  ...(await importActual<typeof import("@huglead/db")>()),
  repositories: { company: { listByKeys: mockListByKeys } },
}));

const MEMBER_URL = "https://linkedin.com/in/ACoAABcd-efGH";
const NO_PERSON = { ...NO_CONTACT, person: null, topSignal: null };

function company(id: string, facts: Partial<Company> = {}): Company {
  return {
    id,
    brandCheckedAt: null,
    brandRequestedAt: null,
    country: null,
    createdAt: new Date(),
    description: null,
    domain: null,
    enrichedAt: null,
    industry: null,
    linkedinUrl: null,
    location: null,
    logoUrl: null,
    name: null,
    size: null,
    type: null,
    updatedAt: new Date(),
    xUrl: null,
    ...facts,
  };
}

function signalOf(details: Partial<NonNullable<TitledLead["topSignal"]>> = {}) {
  return {
    authorHandle: null,
    authorHeadline: null,
    authorName: null,
    companyDomain: null,
    companyName: null,
    kind: "asking" as const,
    parentUrl: null,
    postedAt: new Date(),
    source: "linkedin" as const,
    url: "https://linkedin.com/feed/1",
    ...details,
  };
}

beforeEach(() => {
  mockListByKeys.mockReset();
});

describe("profilesOf", () => {
  it.each([
    ["linkedin", "https://linkedin.com/in/michael-k-davies", "michael-k-davies"],
    ["linkedin", "https://linkedin.com/in/u%c4%9fur-karaman", "uğur-karaman"],
    ["linkedin", "https://linkedin.com/in/u%c4-karaman", "u%c4-karaman"],
    ["linkedin", MEMBER_URL, null],
    ["reddit", "https://reddit.com/user/robin_vale", "robin_vale"],
    ["x", "https://x.com/robinvale", "robinvale"],
  ])("names the %s account at %s: %s", (network, url, username) => {
    expect(profilesOf({ ...NO_PERSON, personKey: url })).toEqual({
      linkedin: null,
      reddit: null,
      x: null,
      [network]: { url, username },
    });
  });

  it("writes the name as its owner does, only when the signal is by that account", () => {
    const lead = { ...NO_PERSON, personKey: "https://x.com/robinvale" };
    const usernameWith = (authorHandle: string) =>
      profilesOf({ ...lead, topSignal: signalOf({ authorHandle }) }).x?.username;

    expect(usernameWith("@RobinVale")).toBe("RobinVale");
    expect(usernameWith("SamHollis")).toBe("robinvale");
  });

  it.each(["reddit:robin", "company:orbit.example", "https://linkedin.com/company/orbit"])(
    "names no account for %s",
    (personKey) => {
      expect(profilesOf({ ...NO_PERSON, personKey })).toEqual({
        linkedin: null,
        reddit: null,
        x: null,
      });
    },
  );
});

describe("companyDetailsOf", () => {
  it("names a company that posts itself by its own name", () => {
    const lead = {
      ...NO_PERSON,
      personKey: "https://linkedin.com/company/orbit",
      topSignal: signalOf({ authorName: "Orbit Labs" }),
    };

    expect(companyDetailsOf(lead, undefined)).toMatchObject({ name: "Orbit Labs", website: null });
  });

  it("shows a stored description to its end", () => {
    const description = "Orbit sells invented tools to small teams. ".repeat(12).trim();
    const lead = { ...NO_PERSON, personKey: "company:orbit", topSignal: signalOf() };
    const orbit = company("orbit", { description, name: "Orbit" });

    expect(companyDetailsOf(lead, orbit)?.description).toBe(description);
  });

  it("shows a company only when a source or a member named it, with links of that company alone", async () => {
    const names = ["Orbit", "Nova", "Vega"] as const;
    const slugs = names.map((name) => name.toLowerCase());
    const pageOf = (slug: string) => `https://linkedin.com/company/${slug}`;
    const anySlug = fc.constantFrom(...slugs);
    const optional = <T>(value: fc.Arbitrary<T>) => fc.option(value, { freq: 2 });
    const anyLead = fc
      .record({
        id: fc.constant("lead"),
        namedCompanyId: optional(anySlug),
        person: optional(
          fc
            .record({
              company: optional(fc.constantFrom(...names)),
              companyId: optional(anySlug),
              name: fc.constant("Robin Vale"),
            })
            .map(newPerson),
        ),
        personKey: fc.constantFrom("https://reddit.com/user/robin", ...slugs.map(pageOf)),
        topSignal: fc
          .record({
            companyDomain: optional(anySlug.map((slug) => `${slug}.example`)),
            companyName: optional(fc.constantFrom(...names)),
            kind: fc.constantFrom("asking" as const, "hiring" as const, "job_change" as const),
            parentUrl: optional(anySlug.map(pageOf)),
          })
          .map(signalOf),
      })
      .map((lead) => ({ ...NO_CONTACT, ...lead }));
    const stored = slugs.map((slug, index) =>
      company(slug, {
        domain: `${slug}.example`,
        linkedinUrl: pageOf(slug),
        logoUrl: `https://cdn.example/companies/${slug}/1.png`,
        name: names[index] ?? null,
        xUrl: `https://x.com/${slug}`,
      }),
    );
    mockListByKeys.mockResolvedValue(stored);

    await fc.assert(
      fc.asyncProperty(anyLead, async (lead) => {
        const details = companyDetailsOf(lead, (await companiesOf([lead])).get(lead.id));
        const { namedCompanyId, person, personKey, topSignal } = lead;
        const named = [
          namedCompanyId,
          person?.company,
          person?.companyId,
          topSignal.companyName,
          topSignal.companyDomain,
          topSignal.parentUrl,
          personKey.includes("/company/") ? personKey : null,
        ].filter((value) => value != null);
        const { linkedinUrl, logoUrl, name, website, xUrl } = details ?? {};
        const linked = [linkedinUrl, logoUrl, website, xUrl].filter((url) => url != null);
        const owners = slugs.filter((slug) => linked.some((url) => url.includes(slug)));

        expect(details === null || named.length > 0).toBe(true);
        expect(owners.length).toBeLessThanOrEqual(1);
        expect(owners.every((slug) => named.join(" ").toLowerCase().includes(slug))).toBe(true);
        expect(owners.length === 0 || owners[0] === name?.toLowerCase().split(".")[0]).toBe(true);
      }),
    );
  });
});
