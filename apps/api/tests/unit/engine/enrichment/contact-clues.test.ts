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
const FORUM = "https://forum.example/late_payer_7";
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
const FROM_FORUM = {
  person: newPerson({ name: "late_payer_7", profileUrl: FORUM }),
  personKey: FORUM,
  topSignal: null,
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
      clues: {
        employer: { domain: null, name: "Orbit" },
        name: { first: "Robin", last: "Orbit" },
        site: null,
        xUrl: null,
      },
      known: "a full name and a company",
      lead: {
        personKey: "https://forum.example/robin",
        topSignal: newStoredSignal({ authorName: "Robin Orbit", companyName: "Orbit" }),
      },
    },
    {
      clues: { employer: NO_EMPLOYER, name: null, site: "orbit.example", xUrl: X },
      known: "an X account and the site in its bio",
      lead: person({ headline: "Building https://orbit.example/", profileUrl: X }),
    },
    {
      clues: { employer: NO_EMPLOYER, name: null, site: "orbit.example", xUrl: X },
      known: "an X account that was not looked up yet and the site in its bio",
      lead: {
        personKey: X,
        topSignal: newStoredSignal({ authorHeadline: "Building orbit.example", source: "x" }),
      },
    },
    {
      clues: {
        employer: { domain: null, name: "Orbit" },
        name: { first: "Robin", last: "Orbit" },
        site: null,
        xUrl: null,
      },
      known: "a LinkedIn member id, a full name and a company",
      lead: person({ company: "Orbit", name: "Robin Orbit", profileUrl: MEMBER_ID }),
    },
  ])("searches with $known", ({ clues, lead }) => {
    expect(cluesOf(newLead(lead), undefined)).toEqual(clues);
  });

  it.each([
    { known: "an X address with only a handle", lead: person({ profileUrl: X }) },
    {
      known: "an X address and a full name",
      lead: person({ name: "Robin Orbit", profileUrl: X }),
    },
    {
      known: "an X account and somebody else's link",
      lead: person({ headline: "I use https://nova.example/?ref=robin", profileUrl: X }),
    },
    {
      known: "an X address with one name and a company",
      lead: person({ company: "Orbit", name: "Robin", profileUrl: X }),
    },
    { known: "a LinkedIn member id", lead: person({ profileUrl: MEMBER_ID }) },
    {
      known: "a LinkedIn member id and a full name",
      lead: person({ name: "Robin Orbit", profileUrl: MEMBER_ID }),
    },
    {
      known: "a LinkedIn member id and a company",
      lead: person({ company: "Orbit", profileUrl: MEMBER_ID }),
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

  it("knows the X account and the website of the company", () => {
    const lead = newLead(person({ company: "Orbit", name: "Robin Orbit", profileUrl: X }));

    expect(cluesOf(lead, company({ domain: "orbit.example", name: "Orbit Inc." }))).toEqual({
      employer: { domain: "orbit.example", name: "Orbit" },
      name: { first: "Robin", last: "Orbit" },
      site: null,
      xUrl: X,
    });
  });

  it.each([
    { isOwn: true, known: "the lead's profile", lead: person({ profileUrl: LINKEDIN }) },
    {
      isOwn: true,
      known: "the lead's profile, of which nothing is stored",
      lead: { personKey: LINKEDIN, topSignal: null },
    },
    {
      isOwn: true,
      known: "the lead's person, next to a member id",
      lead: person({ linkedinUrl: LINKEDIN, name: "Robin Orbit", profileUrl: MEMBER_ID, xUrl: X }),
    },
    {
      isOwn: false,
      known: "somebody who was added",
      lead: { ...FROM_FORUM, editedLinkedinUrl: LINKEDIN },
    },
    {
      isOwn: false,
      known: "somebody else than the lead's person",
      lead: {
        ...person({ name: "Kim Comet", profileUrl: MEMBER_ID }),
        editedLinkedinUrl: LINKEDIN,
      },
    },
    {
      isOwn: false,
      known: "somebody who was found by name and company",
      lead: {
        ...FROM_FORUM,
        contactPerson: { ...newPerson({ profileUrl: LINKEDIN }), employer: null },
      },
    },
    {
      isOwn: false,
      known: "somebody whose X account shows their LinkedIn profile",
      lead: {
        ...FROM_FORUM,
        contactPerson: { ...newPerson({ linkedinUrl: LINKEDIN, profileUrl: X }), employer: null },
      },
    },
  ])("searches by the LinkedIn address alone of $known", ({ isOwn, lead }) => {
    const target = contactTargetOf(newLead(lead), undefined);
    const typed = { editedCompany: "Nova", editedName: "Robin Q. Orbit" };

    expect(target).toEqual({
      hash: expect.any(String),
      isOwn,
      kind: "linkedin",
      linkedinUrl: LINKEDIN,
    });
    expect(contactTargetOf(newLead({ ...lead, ...typed }), undefined)).toEqual(target);
  });

  it.each([
    {
      adds: "a name and a website",
      typed: { editedCompany: "orbit.example", editedName: "Robin Q. Orbit" },
    },
    {
      adds: "a name and a company",
      typed: { editedCompany: "Orbit", editedName: "Robin Orbit" },
    },
  ])("searches for an unknown author once someone adds $adds", ({ typed }) => {
    expect(contactTargetOf(newLead({ ...FROM_FORUM, ...typed }), undefined)).toMatchObject({
      isTyped: true,
      kind: "person",
    });
  });

  it.each([
    { adds: "a full name", typed: { editedName: "Robin Orbit" } },
    { adds: "a company", typed: { editedCompany: "Orbit" } },
    {
      adds: "one name and a company",
      typed: { editedCompany: "Orbit", editedName: "Robin" },
    },
    { adds: "an X profile", typed: { editedXUrl: X } },
    {
      adds: "a name and an X profile",
      typed: { editedName: "Robin Orbit", editedXUrl: X },
    },
  ])("asks for more than $adds", ({ typed }) => {
    expect(contactTargetOf(newLead({ ...FROM_FORUM, ...typed }), undefined)).toBeNull();
  });

  it("searches for another person than the author with nothing that is only known of the author", () => {
    const lead = newLead({
      ...person({ company: "Orbit", name: "Robin Orbit", profileUrl: LINKEDIN, xUrl: X }),
      editedLinkedinUrl: MEMBER_ID,
      topSignal: newStoredSignal({ authorName: "Robin Orbit", companyName: "Orbit" }),
    });
    const orbit = company({ domain: "orbit.example", name: "Orbit" });

    expect(contactTargetOf(lead, orbit)).toBeNull();
    expect(cluesOf({ ...lead, editedCompany: "Nova", editedName: "Kim Comet" }, orbit)).toEqual({
      employer: { domain: null, name: "Nova" },
      name: { first: "Kim", last: "Comet" },
      site: null,
      xUrl: null,
    });
  });

  it("does not take the site in the author's bio for that of another X account", () => {
    const lead = newLead({
      ...person({ headline: "Building orbit.example", name: "Robin Orbit", profileUrl: X }),
      editedXUrl: "https://x.com/kim_comet",
    });

    expect(contactTargetOf(lead, undefined)).toBeNull();
  });

  it("reads a typed website as the company's website and not as its name", () => {
    const typed = { editedCompany: "https://www.orbit.example/team", editedName: "Robin Orbit" };
    const lead = newLead({ ...FROM_FORUM, ...typed });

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
    expect(contactTargetOf(found, undefined)).toMatchObject({ isOwn: true, kind: "linkedin" });
  });

  it("gives the same clues one hash, however they are written, and others another", () => {
    const known = { company: "Orbit", name: "Robin Orbit", profileUrl: X };
    const same = { ...known, company: "Orbit, Inc.", name: "ROBIN ORBIT" };

    expect(hashOf(person(known))).toBe(hashOf(person(same)));
    expect(hashOf(person(known))).not.toBe(hashOf(person({ ...known, company: "Nova" })));
    expect(hashOf(person(known))).not.toBe(
      hashOf(person({ ...known, headline: "Building orbit.example" })),
    );
  });

  it("never searches for the person behind a Reddit account, whatever is typed or was found", () => {
    const maybe = <T>(value: T) => fc.option(fc.constant(value), { nil: null });
    const found = { ...newPerson({ name: "Robin Orbit", profileUrl: LINKEDIN }), employer: null };

    fc.assert(
      fc.property(
        fc.record({
          contactPerson: maybe(found),
          editedCompany: fc.option(fc.constantFrom("Orbit", "orbit.example"), { nil: null }),
          editedLinkedinUrl: maybe(LINKEDIN),
          editedName: fc.option(fc.constantFrom("Robin", "Robin Orbit"), { nil: null }),
          editedXUrl: maybe(X),
        }),
        fc.constantFrom(
          FROM_REDDIT,
          { ...FROM_REDDIT, person: null },
          { ...FROM_REDDIT, person: null, personKey: "reddit:late_payer_7" },
        ),
        fc.constantFrom(undefined, company({ domain: "orbit.example", name: "Orbit" })),
        (known, account, employer) => {
          expect(contactTargetOf(newLead({ ...account, ...known }), employer)).toBeNull();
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
    expect(profileCluesOf(lead, { person: null, profileUrl: MEMBER_ID }, undefined)).toMatchObject({
      linkedinUrl: MEMBER_ID,
      name: null,
    });
  });
});
