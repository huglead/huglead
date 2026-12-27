import type { Company } from "@huglead/db";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  contactTargetOf,
  isCompanyOnly,
  profileCluesOf,
} from "../../../../src/engine/enrichment/contact-clues.js";
import { newLead, newPerson, newStoredSignal } from "../../../helpers/people.js";

const LINKEDIN = "https://linkedin.com/in/robin-orbit";
const MEMBER_ID = "https://linkedin.com/in/ACoAAbCdEf";
const X = "https://x.com/robin_orbit";
const REDDIT = "https://reddit.com/user/late_payer_7";
const COMPANY_PAGE = "https://linkedin.com/company/orbit";

const FROM_REDDIT = {
  person: newPerson({ name: "Robin Orbit", profileUrl: REDDIT }),
  personKey: REDDIT,
  topSignal: newStoredSignal({
    authorHandle: "late_payer_7",
    authorName: "Robin Orbit",
    companyDomain: "orbit.example",
    companyName: "Orbit",
    source: "reddit",
  }),
};
const NO_EMPLOYER = { domain: null, name: null };

function person(data: Parameters<typeof newPerson>[0]) {
  const known = newPerson(data);
  return { person: known, personKey: known.profileUrl };
}

function company(data: Partial<Company>): Company {
  return {
    id: "company-1",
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
    ...data,
  };
}

function cluesOf(...args: Parameters<typeof contactTargetOf>) {
  const target = contactTargetOf(...args);
  return target?.kind === "person" ? target.clues : null;
}

function hashOf(data: Parameters<typeof newLead>[0]): string | undefined {
  return contactTargetOf(newLead(data), undefined)?.hash;
}

describe("contactTargetOf", () => {
  it.each([
    {
      clues: { employer: NO_EMPLOYER, linkedinUrl: LINKEDIN, name: null, xUrl: null },
      known: "a LinkedIn address",
      lead: person({ profileUrl: LINKEDIN }),
    },
    {
      clues: {
        employer: { domain: null, name: "Orbit" },
        linkedinUrl: null,
        name: { first: "Robin", last: "Orbit" },
        xUrl: null,
      },
      known: "a full name and a company",
      lead: {
        personKey: "https://forum.example/robin",
        topSignal: newStoredSignal({ authorName: "Robin Orbit", companyName: "Orbit" }),
      },
    },
    {
      clues: {
        employer: NO_EMPLOYER,
        linkedinUrl: null,
        name: { first: "Robin", last: "Orbit" },
        xUrl: X,
      },
      known: "an X address and a full name",
      lead: person({ name: "Robin Orbit", profileUrl: X }),
    },
  ])("searches with $known", ({ clues, lead }) => {
    expect(cluesOf(newLead(lead), undefined)).toEqual(clues);
  });

  it.each([
    { known: "an X address with only a handle", lead: person({ profileUrl: X }) },
    {
      known: "an X address with one name and a company",
      lead: person({ company: "Orbit", name: "Robin", profileUrl: X }),
    },
    { known: "a Reddit account", lead: FROM_REDDIT },
    {
      known: "a Reddit account that was not looked up yet",
      lead: { ...FROM_REDDIT, person: null },
    },
    {
      known: "a full name alone",
      lead: {
        personKey: "https://forum.example/robin",
        topSignal: newStoredSignal({ authorName: "Robin Orbit" }),
      },
    },
    { known: "a company without a website", lead: { personKey: COMPANY_PAGE } },
    { known: "a page without an author", lead: { topSignal: null, personKey: "page:1" } },
  ])("does not search with only $known", ({ lead }) => {
    expect(contactTargetOf(newLead(lead), undefined)).toBeNull();
  });

  it("sends the readable LinkedIn address, the X account and the website of the company", () => {
    const lead = newLead({
      ...person({
        company: "Orbit",
        linkedinUrl: LINKEDIN,
        name: "Robin Orbit",
        profileUrl: MEMBER_ID,
        xUrl: X,
      }),
    });

    expect(cluesOf(lead, company({ domain: "orbit.example", name: "Orbit Inc." }))).toEqual({
      employer: { domain: "orbit.example", name: "Orbit" },
      linkedinUrl: LINKEDIN,
      name: { first: "Robin", last: "Orbit" },
      xUrl: X,
    });
  });

  it.each([
    { adds: "a LinkedIn profile", typed: { editedLinkedinUrl: LINKEDIN } },
    {
      adds: "a name and a website",
      typed: { editedCompany: "orbit.example", editedName: "Robin Q. Orbit" },
    },
    {
      adds: "a name and a company",
      typed: { editedCompany: "Orbit", editedName: "Robin Orbit" },
    },
    {
      adds: "a name and an X profile",
      typed: { editedName: "Robin Orbit", editedXUrl: X },
    },
  ])("searches from a Reddit account once someone adds $adds", ({ typed }) => {
    const target = contactTargetOf(
      newLead({ ...FROM_REDDIT, topSignal: null, ...typed }),
      undefined,
    );

    expect(target).toMatchObject({ isTyped: true, kind: "person", ownProfileUrl: null });
    expect(JSON.stringify(target?.kind === "person" ? target.clues : null)).not.toContain("reddit");
  });

  it.each([
    { adds: "a full name", typed: { editedName: "Robin Orbit" } },
    { adds: "a company", typed: { editedCompany: "Orbit" } },
    {
      adds: "one name and a company",
      typed: { editedCompany: "Orbit", editedName: "Robin" },
    },
    { adds: "an X profile", typed: { editedXUrl: X } },
  ])("asks for more than $adds", ({ typed }) => {
    const unnamed = {
      ...FROM_REDDIT,
      person: newPerson({ name: "late_payer_7", profileUrl: REDDIT }),
      topSignal: null,
    };
    expect(contactTargetOf(newLead({ ...unnamed, ...typed }), undefined)).toBeNull();
  });

  it("searches for another person than the author with nothing that is only known of the author", () => {
    const lead = newLead({
      ...person({ company: "Orbit", name: "Robin Orbit", profileUrl: LINKEDIN, xUrl: X }),
      editedLinkedinUrl: "https://linkedin.com/in/kim-comet",
      topSignal: newStoredSignal({ authorName: "Robin Orbit", companyName: "Orbit" }),
    });
    const kim = { linkedinUrl: "https://linkedin.com/in/kim-comet", name: null, xUrl: null };

    expect(cluesOf(lead, company({ domain: "orbit.example", name: "Orbit" }))).toEqual({
      ...kim,
      employer: NO_EMPLOYER,
    });
    expect(cluesOf({ ...lead, editedCompany: "Nova", editedName: "Kim Comet" }, undefined)).toEqual(
      {
        ...kim,
        employer: { domain: null, name: "Nova" },
        name: { first: "Kim", last: "Comet" },
      },
    );
  });

  it("reads a typed website as the company's website and not as its name", () => {
    const typed = { editedCompany: "https://www.orbit.example/team", editedName: "Robin Orbit" };
    const lead = newLead({ ...FROM_REDDIT, topSignal: null, ...typed });

    expect(cluesOf(lead, undefined)?.employer).toEqual({ domain: "orbit.example", name: null });
  });

  it("looks for someone at a company of which nobody is known, by its website", () => {
    const lead = newLead({
      personKey: COMPANY_PAGE,
      topSignal: newStoredSignal({ companyDomain: "orbit.example", kind: "hiring" }),
    });

    expect(isCompanyOnly(lead)).toBe(true);
    expect(contactTargetOf(lead, undefined)).toMatchObject({
      domain: "orbit.example",
      kind: "company",
    });

    const found = newLead({ ...lead, person: newPerson({ profileUrl: LINKEDIN }) });
    expect(isCompanyOnly(found)).toBe(false);
    expect(contactTargetOf(found, undefined)).toMatchObject({ kind: "person" });
  });

  it("gives the same clues one hash, however they are written, and others another", () => {
    const known = { company: "Orbit", name: "Robin Orbit", profileUrl: X };
    const same = { ...known, company: "Orbit, Inc.", name: "ROBIN ORBIT" };

    expect(hashOf(person(known))).toBe(hashOf(person(same)));
    expect(hashOf(person(known))).not.toBe(hashOf(person({ ...known, company: "Nova" })));
    expect(hashOf(person(known))).not.toBe(hashOf(person({ ...known, linkedinUrl: LINKEDIN })));
  });

  it("never sends a Reddit address, nor searches from one by itself", () => {
    const maybe = <T>(value: T) => fc.option(fc.constant(value), { nil: null });

    fc.assert(
      fc.property(
        fc.record({
          editedCompany: maybe("Orbit"),
          editedLinkedinUrl: maybe(LINKEDIN),
          editedName: fc.option(fc.constantFrom("Robin", "Robin Orbit"), { nil: null }),
          editedXUrl: maybe(X),
        }),
        fc.record({ linkedinUrl: maybe(REDDIT), xUrl: maybe(REDDIT) }),
        fc.boolean(),
        (typed, addresses, isLookedUp) => {
          const found = isLookedUp ? newPerson({ ...addresses, profileUrl: REDDIT }) : null;
          const target = contactTargetOf(
            newLead({ ...FROM_REDDIT, ...typed, person: found }),
            undefined,
          );
          const isAnythingTyped = Object.values(typed).some((detail) => detail !== null);

          expect(target === null || isAnythingTyped).toBe(true);
          expect(JSON.stringify(target?.kind === "person" ? target.clues : null)).not.toMatch(
            /reddit|late_payer/,
          );
        },
      ),
    );
  });
});

describe("profileCluesOf", () => {
  it("says about a profile what is known before payment, and too little about a handle", () => {
    const lead = newLead({
      personKey: X,
      topSignal: newStoredSignal({
        authorName: "Robin Orbit",
        companyDomain: "orbit.example",
        companyName: "Orbit",
        source: "x",
      }),
    });

    expect(profileCluesOf(lead, { person: null, profileUrl: X }, undefined)).toEqual({
      employer: { domain: "orbit.example", name: "Orbit" },
      linkedinUrl: null,
      name: { first: "Robin", last: "Orbit" },
      xUrl: X,
    });
    expect(
      profileCluesOf(
        { ...lead, topSignal: newStoredSignal({ authorName: "robin", source: "x" }) },
        { person: null, profileUrl: X },
        undefined,
      ),
    ).toBeNull();
  });

  it("does not take the author's name for another person's profile", () => {
    const lead = newLead({
      personKey: X,
      topSignal: newStoredSignal({ authorName: "Robin Orbit", source: "x" }),
    });

    expect(profileCluesOf(lead, { person: null, profileUrl: LINKEDIN }, undefined)).toMatchObject({
      linkedinUrl: LINKEDIN,
      name: null,
    });
  });
});
