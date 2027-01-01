import { describe, expect, it } from "vitest";
import {
  everyProfileOf,
  hasPerson,
  leadCompanyOf,
  leadPositionOf,
  profileUrlOf,
  shownNameOf,
  shownPersonOf,
  shownRoleOf,
} from "../../../src/engine/lead-facts.js";
import { newLead, newPerson, newStoredSignal } from "../../helpers/people.js";

const REDDIT = "https://reddit.com/user/robin_7";
const FOUND_WITH = newPerson({
  avatarUrl: "https://cdn.example/reddit.png",
  company: "Tern",
  email: "robin@tern.example",
  headline: "Reddit bio",
  location: "Porto, Portugal",
  name: "robin_7",
  profileUrl: REDDIT,
  role: "Writer",
  xUrl: "https://x.com/robin_7",
});
const CONTACT = {
  ...newPerson({
    avatarUrl: "https://cdn.example/linkedin.png",
    company: "Orbit",
    email: "robin@orbit.example",
    headline: "LinkedIn headline",
    location: "Lisbon, Portugal",
    name: "Robin Orbit",
    profileUrl: "https://linkedin.com/in/robin-orbit",
    role: "Director",
    xUrl: "https://x.com/robin_orbit",
  }),
  employer: null,
};
const TYPED = {
  editedEmail: "robin@typed.example",
  editedLinkedinUrl: "https://linkedin.com/in/robin-typed",
  editedLocation: "Porto, Portugal",
  editedName: "Robin Typed",
  editedPosition: "Owner",
  editedXUrl: "https://x.com/robin_typed",
};
const LEAD = newLead({
  person: FOUND_WITH,
  personKey: REDDIT,
  topSignal: newStoredSignal({ authorHandle: "u/robin_7", authorName: "robin_7" }),
});

describe("who a lead is", () => {
  it("takes what was typed, then the person found from it, then the one it was found with", () => {
    const linked = { ...LEAD, contactPerson: CONTACT };

    expect(shownPersonOf(LEAD)).toMatchObject({
      company: "Tern",
      email: "robin@tern.example",
      linkedinUrl: null,
      name: "robin_7",
      role: "Writer",
      xUrl: "https://x.com/robin_7",
    });
    expect(shownPersonOf(linked)).toMatchObject({
      avatarUrl: "https://cdn.example/linkedin.png",
      company: "Orbit",
      email: "robin@orbit.example",
      headline: "LinkedIn headline",
      linkedinUrl: "https://linkedin.com/in/robin-orbit",
      location: "Lisbon, Portugal",
      name: "Robin Orbit",
      role: "Director",
    });
    expect(shownPersonOf({ ...linked, ...TYPED })).toMatchObject({
      company: "Orbit",
      email: "robin@typed.example",
      linkedinUrl: "https://linkedin.com/in/robin-typed",
      location: "Porto, Portugal",
      name: "Robin Typed",
      role: "Owner",
      xUrl: "https://x.com/robin_typed",
    });
  });

  it("falls back to the post when nobody was looked up", () => {
    const lead = newLead({
      personKey: "page:1",
      topSignal: newStoredSignal({ authorHandle: "@robin", authorHeadline: "Runs a studio" }),
    });

    expect(shownNameOf(lead)).toBe("@robin");
    expect(leadPositionOf(lead, undefined)).toBe("Runs a studio");
    expect(profileUrlOf(lead)).toBeNull();
    expect(shownNameOf({ ...lead, editedName: "Robin Typed" })).toBe("Robin Typed");
    expect(profileUrlOf({ ...lead, personKey: "https://forum.example/robin" })).toBe(
      "https://forum.example/robin",
    );
  });

  it("fills a job nobody found from the newest LinkedIn headline, and only a job at the company shown", () => {
    const lead = newLead({
      person: newPerson({ headline: "Founder of Orbit | Runner", location: "Lisbon, Portugal" }),
      topSignal: newStoredSignal({ authorHeadline: "Head of Growth at Tern" }),
    });
    const jobAndCompany = (shown: typeof lead) => [
      leadPositionOf(shown, undefined),
      leadCompanyOf(shown, undefined),
    ];

    expect(jobAndCompany(lead)).toEqual(["Founder", "Orbit"]);
    expect(jobAndCompany({ ...lead, person: null })).toEqual(["Head of Growth", "Tern"]);
    expect(shownRoleOf({ ...lead, editedCompany: "Orbit, Inc." }, undefined)).toBe("Founder");
    expect(shownRoleOf({ ...lead, editedCompany: "Quill" }, undefined)).toBeNull();
    expect(shownRoleOf({ ...lead, editedPosition: "Owner" }, undefined)).toBe("Owner");
  });

  it("leaves out a position that only repeats the company, unless somebody typed it", () => {
    const orbit = { company: "Orbit", role: "Orbit, Inc." };
    const lead = newLead({ person: newPerson(orbit) });
    const headline = "Founder of Orbit";
    const positionOf = (changes: Partial<typeof lead>) =>
      leadPositionOf({ ...lead, ...changes }, undefined);

    expect(shownPersonOf(lead)).toMatchObject({ company: "Orbit", role: null });
    expect(positionOf({})).toBeNull();
    expect(positionOf({ person: newPerson({ ...orbit, headline }) })).toBe("Founder");
    expect(positionOf({ person: newPerson({ company: "Orbit", headline: "Orbit" }) })).toBeNull();
    expect(positionOf({ editedPosition: "Orbit" })).toBe("Orbit");
  });

  it.each([
    ["the post names", newStoredSignal({ companyName: "Orbit" }), undefined],
    ["only the matched company names", newStoredSignal(), { name: "Orbit" }],
  ])("leaves out a position that repeats the company %s", (_case, topSignal, company) => {
    for (const repeated of [{ role: "Orbit" }, { headline: "Orbit" }]) {
      const lead = newLead({ person: newPerson(repeated), topSignal });

      expect(leadCompanyOf(lead, company)).toBe("Orbit");
      expect(leadPositionOf(lead, company)).toBeNull();
    }
  });

  it("reads a job on X from the post, whose line breaks the stored bio lacks", () => {
    const profileUrl = "https://x.com/robin_orbit";
    const lead = newLead({
      person: newPerson({ headline: "Founder of Orbit Dad", profileUrl }),
      personKey: profileUrl,
      topSignal: newStoredSignal({ authorHeadline: "Founder of Orbit\nDad", source: "x" }),
    });

    expect(leadCompanyOf(lead, undefined)).toBe("Orbit");
  });

  it("keeps the X account a lead was found with", () => {
    const lead = { ...LEAD, contactPerson: CONTACT };
    expect(shownPersonOf(lead).xUrl).toBe("https://x.com/robin_7");
  });

  it("never mixes the job of one person with the company of another", () => {
    const contactPerson = { ...CONTACT, company: null, role: "Director" };
    expect(shownPersonOf({ ...LEAD, contactPerson })).toMatchObject({
      company: null,
      role: "Director",
    });

    const jobless = { ...CONTACT, company: null, role: null };
    expect(shownPersonOf({ ...LEAD, contactPerson: jobless })).toMatchObject({
      company: "Tern",
      role: "Writer",
    });
  });

  it("shows nothing about the person a lead was found with once somebody else is behind it", () => {
    const kim = "https://linkedin.com/in/kim-comet";
    const profileUrl = "https://linkedin.com/in/robin-orbit";
    const lead = newLead({
      person: { ...FOUND_WITH, linkedinUrl: null, profileUrl },
      personKey: profileUrl,
      topSignal: newStoredSignal({
        authorHeadline: "Writer at Tern",
        authorName: "Robin Orbit",
        companyName: "Tern",
      }),
    });
    const contactPerson = {
      ...newPerson({ name: "Kim Comet", profileUrl: kim }),
      employer: null,
    };
    const nobody = { avatarUrl: null, company: null, email: null, role: null, xUrl: null };

    for (const typed of [{}, { editedLinkedinUrl: kim }]) {
      const linked = { ...lead, ...typed, contactPerson };
      expect(shownPersonOf(linked)).toMatchObject({
        ...nobody,
        linkedinUrl: kim,
        name: "Kim Comet",
      });
      expect(leadCompanyOf(linked, undefined)).toBeNull();
      expect(leadPositionOf(linked, undefined)).toBeNull();
    }

    expect(shownPersonOf({ ...lead, editedLinkedinUrl: kim })).toMatchObject({
      email: "robin@tern.example",
      linkedinUrl: kim,
      name: "robin_7",
    });
    const memberId = { ...contactPerson, profileUrl: "https://linkedin.com/in/ACoAAbCdEf" };
    expect(shownPersonOf({ ...lead, contactPerson: memberId })).toMatchObject({
      email: "robin@tern.example",
    });
  });

  it("shows the found company and its role for a typed website it belongs to, else what was typed", () => {
    const employed = {
      ...LEAD,
      contactPerson: { ...CONTACT, employer: { domain: "orbit.example" } },
    };

    expect(shownPersonOf({ ...employed, editedCompany: "orbit.example" })).toMatchObject({
      company: "Orbit",
      role: "Director",
    });
    expect(
      shownPersonOf({ ...LEAD, contactPerson: CONTACT, editedCompany: "Orbit" }),
    ).toMatchObject({ company: "Orbit", role: "Director" });
    expect(shownPersonOf({ ...employed, editedCompany: "Quill" })).toMatchObject({
      company: "Quill",
      companyId: null,
      role: null,
    });
    expect(leadCompanyOf({ ...employed, editedCompany: "Quill" }, undefined)).toBe("Quill");
  });

  it("has the profiles of the person alone, and those somebody typed in place of the found ones", () => {
    const { profileUrl: contactUrl, xUrl: contactOnX } = CONTACT;
    const linked = { ...LEAD, contactPerson: CONTACT };
    const memberUrl = "https://linkedin.com/in/ACoAAbCdEf";

    expect(new Set(everyProfileOf(linked))).toEqual(
      new Set([contactUrl, contactOnX, "https://x.com/robin_7", REDDIT]),
    );
    expect(new Set(everyProfileOf({ ...linked, personKey: memberUrl }))).toEqual(
      new Set([contactUrl, memberUrl, contactOnX, "https://x.com/robin_7", REDDIT]),
    );
    expect(new Set(everyProfileOf({ ...linked, ...TYPED }))).toEqual(
      new Set([TYPED.editedLinkedinUrl, TYPED.editedXUrl, REDDIT]),
    );
    expect(
      new Set(everyProfileOf({ ...linked, personKey: "https://linkedin.com/in/sam" })),
      "somebody else is behind it",
    ).toEqual(new Set([contactUrl, contactOnX]));
  });

  it("knows a person from any detail, and none for a company", () => {
    const company = newLead({
      personKey: "https://linkedin.com/company/orbit",
      topSignal: newStoredSignal({ companyName: "Orbit", kind: "hiring" }),
    });

    expect(hasPerson(company)).toBe(false);
    expect(hasPerson({ ...company, editedName: "Robin Typed" })).toBe(true);
    expect(hasPerson({ ...company, editedXUrl: "https://x.com/robin_typed" })).toBe(true);
    expect(hasPerson({ ...company, contactPerson: CONTACT })).toBe(true);
    expect(hasPerson(LEAD)).toBe(true);
  });
});
