import { describe, expect, it } from "vitest";
import {
  CompanyRepository,
  type CompanyBrand,
  type CompanyFacts,
  type CompanyLookup,
} from "../../src/repositories/company.repository.js";
import { useScratchPrisma } from "../helpers/scratch-d1.js";

const d1 = useScratchPrisma();

const PAGE = "https://linkedin.com/company/orbit";
const LONG_AGO = new Date("2026-09-01T00:00:00.000Z");
const NOW = new Date("2026-12-01T00:00:00.000Z");
const LATER = new Date("2026-12-02T00:00:00.000Z");
const FACTS: CompanyFacts = {
  country: "PT",
  description: "Invented tools",
  industry: "Software",
  location: "Lisbon",
  name: "Orbit",
  size: "11-50",
  type: "Private",
};
const LOOKUP: CompanyLookup = {
  domain: "orbit.example",
  enrichedAt: NOW,
  facts: FACTS,
  linkedinUrl: PAGE,
};

const BRAND: CompanyBrand = {
  country: "PT",
  description: "Tools in the company's own words",
  industry: "Invoicing",
  linkedinUrl: "https://linkedin.com/company/orbit-labs",
  location: "Porto",
  size: "11-50",
  xUrl: "https://x.com/orbit",
};

function companies(): CompanyRepository {
  return new CompanyRepository(d1.client);
}

describe("CompanyRepository on D1", () => {
  it.each([{ domain: "orbit.example" }, { linkedinUrl: PAGE }])(
    "stores a company once, also when asked several times at once: %o",
    async (identity) => {
      const found = await Promise.all(
        Array.from({ length: 5 }, async () => companies().findOrCreate(identity)),
      );

      expect(new Set(found.map(({ id }) => id)).size).toBe(1);
      expect(found[0]).toMatchObject({ ...identity, enrichedAt: null, name: null });
      await expect(d1.client.company.count()).resolves.toBe(1);
    },
  );

  it("keeps the logo a company has", async () => {
    const { id } = await companies().findOrCreate({ linkedinUrl: PAGE });

    await expect(companies().setLogoIfNone(id, "https://cdn.example/1.png")).resolves.toBe(true);
    await expect(companies().setLogoIfNone(id, "https://cdn.example/2.png")).resolves.toBe(false);
    await expect(companies().findById(id)).resolves.toMatchObject({
      logoUrl: "https://cdn.example/1.png",
    });
  });

  it("keeps the name a company has", async () => {
    const { id } = await companies().findOrCreate({ linkedinUrl: PAGE });

    await companies().setNameIfNone(id, "Orbit");
    await companies().setNameIfNone(id, "Tern");

    await expect(companies().findById(id)).resolves.toMatchObject({ name: "Orbit" });
  });

  it("keeps a lookup under both the website and the LinkedIn page", async () => {
    const { id } = await companies().findOrCreate({ linkedinUrl: PAGE });

    await companies().saveLookup(id, LOOKUP);

    const stored = { ...FACTS, domain: "orbit.example", enrichedAt: NOW, id, linkedinUrl: PAGE };
    await expect(companies().findOrCreate({ domain: "orbit.example" })).resolves.toMatchObject(
      stored,
    );
    await expect(companies().findOrCreate({ linkedinUrl: PAGE })).resolves.toMatchObject(stored);
  });

  it("fills in the row that already has the website, unless it was looked up itself", async () => {
    const waiting = await companies().findOrCreate({ domain: "orbit.example" });
    const known = await companies().findOrCreate({ domain: "nova.example" });
    await companies().saveLookup(known.id, {
      ...LOOKUP,
      domain: "nova.example",
      facts: { ...FACTS, name: "Nova" },
      linkedinUrl: null,
    });
    const { id } = await companies().findOrCreate({ linkedinUrl: PAGE });
    const other = await companies().findOrCreate({ linkedinUrl: `${PAGE}-two` });

    await companies().saveLookup(id, LOOKUP);
    await companies().saveLookup(other.id, {
      ...LOOKUP,
      domain: "nova.example",
      linkedinUrl: null,
    });

    await expect(companies().findById(id)).resolves.toMatchObject({ ...FACTS, domain: null });
    await expect(companies().findById(waiting.id)).resolves.toMatchObject({
      ...FACTS,
      domain: "orbit.example",
      enrichedAt: NOW,
    });
    await expect(companies().findById(known.id)).resolves.toMatchObject({ name: "Nova" });
  });

  it("remembers a lookup that found nothing, and changes nothing else", async () => {
    const { id } = await companies().findOrCreate({ domain: "orbit.example" });

    await companies().saveLookup(id, {
      domain: null,
      enrichedAt: NOW,
      facts: null,
      linkedinUrl: null,
    });

    await expect(companies().findById(id)).resolves.toMatchObject({
      domain: "orbit.example",
      enrichedAt: NOW,
      linkedinUrl: null,
      name: null,
    });
  });

  it("keeps what a lookup does not say", async () => {
    const { id } = await companies().findOrCreate({ domain: "orbit.example" });
    await companies().saveBrand(id, BRAND);

    await companies().saveLookup(id, {
      ...LOOKUP,
      facts: { ...FACTS, industry: null, size: "42" },
    });

    await expect(companies().findById(id)).resolves.toMatchObject({
      ...FACTS,
      industry: BRAND.industry,
      size: "42",
    });
  });

  it("asks once for the brand of a company that is due", async () => {
    const { id } = await companies().findOrCreate({ domain: "orbit.example" });
    const { id: unknown } = await companies().findOrCreate({ linkedinUrl: PAGE });
    const check = { checkedBefore: LONG_AGO, now: NOW, requestedBefore: LONG_AGO };

    const asked = await Promise.all(
      Array.from({ length: 5 }, async () => companies().requestBrand(id, check)),
    );
    expect(asked.filter(Boolean)).toHaveLength(1);
    await expect(companies().requestBrand(unknown, check)).resolves.toBe(false);
    await expect(companies().requestBrand(id, { ...check, requestedBefore: LATER })).resolves.toBe(
      true,
    );

    await companies().endBrandRequest(id);
    await expect(companies().requestBrand(id, check)).resolves.toBe(true);
  });

  it("lets one caller check a brand, until that is undone or too long ago", async () => {
    const { id } = await companies().findOrCreate({ domain: "orbit.example" });
    const check = { checkedBefore: LONG_AGO, now: NOW };
    const start = async () => companies().startBrandCheck(id, check);

    const started = await Promise.all(Array.from({ length: 5 }, start));
    expect(started.filter(Boolean)).toHaveLength(1);
    await expect(companies().requestBrand(id, { ...check, requestedBefore: LATER })).resolves.toBe(
      false,
    );

    await companies().undoBrandCheck(id, null);
    await expect(start()).resolves.toBe(true);
    await expect(companies().startBrandCheck(id, { ...check, checkedBefore: LATER })).resolves.toBe(
      true,
    );
  });

  it("fills the facts of a brand in where none is known, with its own words and X page", async () => {
    const { id } = await companies().findOrCreate({ linkedinUrl: PAGE });
    await companies().saveBrand(id, BRAND);
    await expect(companies().findById(id)).resolves.toMatchObject({ ...BRAND, linkedinUrl: PAGE });

    const next = { ...BRAND, description: null, industry: "Retail", size: "7", xUrl: null };
    await companies().saveBrand(id, { ...next, country: "ES", location: "Madrid" });
    await expect(companies().findById(id)).resolves.toMatchObject({ ...BRAND, linkedinUrl: PAGE });

    await companies().saveBrand(id, { ...BRAND, description: "Newer words" });
    await expect(companies().findById(id)).resolves.toMatchObject({ description: "Newer words" });
  });

  it("lists each company once, whichever keys name it, for more keys than one query takes", async () => {
    const domains = Array.from({ length: 120 }, (_, index) => `site-${String(index)}.example`);
    await d1.client.company.createMany({
      data: domains.map((domain, index) => ({ domain, id: `c_${String(index)}` })),
    });
    await d1.client.company.update({ where: { id: "c_0" }, data: { linkedinUrl: PAGE } });

    const listed = await companies().listByKeys({
      domains: [...domains, "unknown.example"],
      ids: ["c_0", "c_1"],
      linkedinUrls: [PAGE],
    });

    expect(listed.map(({ domain }) => domain).toSorted()).toEqual(domains.toSorted());
  });
});
