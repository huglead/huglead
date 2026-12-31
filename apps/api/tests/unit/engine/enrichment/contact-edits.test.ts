import type { LeadWithContext } from "@huglead/db";
import { describe, expect, it } from "vitest";
import { canTypeCompany, contactEditOf } from "../../../../src/engine/enrichment/contact-edits.js";
import { newLead, newPerson, newStoredSignal } from "../../../helpers/people.js";

const LINKEDIN = "https://linkedin.com/in/robin-orbit";
const MEMBER_ID = "https://linkedin.com/in/ACoAAbCdEf";
const KIM = "https://linkedin.com/in/kim-comet";
const X = "https://x.com/robin_orbit";
const REDDIT = "https://reddit.com/user/late_payer_7";

function foundLead(
  typed: Partial<LeadWithContext>,
  contact: Parameters<typeof newPerson>[0] = {},
): LeadWithContext {
  return newLead({
    contactPerson: {
      ...newPerson({ company: "Orbit", name: "Robin Orbit", profileUrl: LINKEDIN, ...contact }),
      employer: null,
    },
    contactPersonId: "person-2",
    person: newPerson({ name: "late_payer_7", profileUrl: REDDIT }),
    personKey: REDDIT,
    topSignal: newStoredSignal({ source: "reddit" }),
    ...typed,
  });
}

function companyLead(found: Parameters<typeof newPerson>[0] = {}): LeadWithContext {
  return newLead({
    person: newPerson({ name: "Robin Orbit", profileUrl: LINKEDIN, ...found }),
    personId: "person-1",
    personKey: "company:orbit.example",
    topSignal: newStoredSignal({ companyName: "Orbit", kind: "hiring" }),
  });
}

describe("contactEditOf", () => {
  it("only names what changes, and lets a search that failed be tried again with new clues", () => {
    const lead = newLead({ editedName: "Robin Orbit", editedPosition: "Owner" });
    const dataOf = (body: Parameters<typeof contactEditOf>[1]) => contactEditOf(lead, body).data;

    expect(dataOf({ name: "Robin Orbit", position: "Owner" })).toEqual({});
    expect(dataOf({ position: "Director" })).toEqual({ editedPosition: "Director" });
    expect(dataOf({ location: "Lisbon" })).toEqual({ editedLocation: "Lisbon" });
    expect(dataOf({ email: "robin@orbit.example" })).toEqual({
      editedEmail: "robin@orbit.example",
    });
    expect(dataOf({ linkedinUrl: KIM })).toEqual({
      contactFailedAt: null,
      editedLinkedinUrl: KIM,
    });
  });

  it("drops the messages that call a person by a name that is corrected", () => {
    const messages = {
      direct: { subject: null, templateVersion: 1, text: "Hi Robin, worth a look?" },
      reply: { subject: null, templateVersion: 1, text: "Happens to us all." },
    };
    const lead = newLead({ channel: "direct", channelReason: "Writes there", messages });
    const named = { ...lead, person: newPerson({ name: "Robin Orbit" }) };

    expect(contactEditOf(named, { name: "Robyn Orbit" }).data).toEqual({
      channel: null,
      channelReason: null,
      contactFailedAt: null,
      draftFailedAt: null,
      draftRequestedAt: null,
      editedName: "Robyn Orbit",
      messages: { reply: messages.reply },
    });
  });

  it.each([
    {
      because: "the profile they were found by was replaced",
      body: { linkedinUrl: KIM },
      lead: foundLead({ editedLinkedinUrl: LINKEDIN }),
    },
    {
      because: "their profile is another one than the one that is added",
      body: { linkedinUrl: KIM },
      lead: foundLead({ editedCompany: "Orbit", editedName: "Robin Orbit" }),
    },
    {
      because: "the X profile they were found by was cleared",
      body: { xUrl: null },
      lead: foundLead({ editedName: "Robin Orbit", editedXUrl: X }),
    },
    {
      because: "their X profile is another one",
      body: { xUrl: "https://x.com/kim_comet" },
      lead: foundLead({ editedCompany: "Orbit", editedName: "Robin Orbit" }, { xUrl: X }),
    },
    {
      because: "the name is someone else's",
      body: { name: "Kim Comet" },
      lead: foundLead({ editedCompany: "Orbit", editedName: "Robin Orbit" }),
    },
    {
      because: "they do not work at the company",
      body: { company: "Nova" },
      lead: foundLead({ editedCompany: "Orbit", editedName: "Robin Orbit" }),
    },
  ])("takes the found person off when $because", ({ body, lead }) => {
    const { data, lead: edited } = contactEditOf(lead, body);

    expect(data).toMatchObject({ contactPersonId: null });
    expect(edited).toMatchObject({ contactPerson: null, person: lead.person });
  });

  it.each([
    { because: "another profile is added", body: { linkedinUrl: KIM } },
    {
      because: "another X profile is added",
      body: { xUrl: "https://x.com/kim_comet" },
      found: { xUrl: X },
    },
    { because: "another name is typed", body: { name: "Kim Comet" } },
    {
      because: "another name is typed next to an X profile nobody knew",
      body: { name: "Kim Comet", xUrl: "https://x.com/kim_comet" },
    },
  ])("takes the person off who was found at a company when $because", ({ body, found }) => {
    const { data, lead } = contactEditOf(companyLead(found), body);

    expect(data).toMatchObject({ contactPersonId: null, personId: null });
    expect(lead).toMatchObject({ contactPerson: null, person: null });
  });

  it.each([
    { because: "their name is only written in another way", body: { name: "Rob Orbit" } },
    { because: "an X profile nobody knew is added", body: { xUrl: X } },
    {
      because: "only a position and an email are added",
      body: { email: "r@o.example", position: "Owner" },
    },
    {
      because: "only the unreadable form of their profile is known",
      body: { linkedinUrl: LINKEDIN },
      found: { profileUrl: MEMBER_ID },
    },
    {
      because: "nobody knows their name",
      body: { name: "Kim Comet" },
      found: { name: null },
    },
    {
      because: "the added profile is theirs, whatever they are called",
      body: { name: "Kim Comet" },
      found: { linkedinUrl: LINKEDIN, profileUrl: MEMBER_ID },
      typed: { editedLinkedinUrl: LINKEDIN },
    },
  ])("keeps the person who was found at a company when $because", ({ body, found, typed }) => {
    const lead = { ...companyLead(found), ...typed };
    const change = contactEditOf(lead, body);

    expect(change.data).not.toHaveProperty("personId");
    expect(change.lead.person).toEqual(lead.person);
  });

  it.each([
    {
      because: "the added profile is theirs",
      body: { linkedinUrl: LINKEDIN },
      lead: foundLead({ editedCompany: "Orbit", editedName: "Robin Orbit" }),
    },
    {
      because: "only the unreadable form of their profile is known",
      body: { linkedinUrl: LINKEDIN },
      lead: foundLead({ editedName: "Robin Orbit" }, { profileUrl: MEMBER_ID }),
    },
    {
      because: "their name is only written in another way",
      body: { name: "Rob Orbit" },
      lead: foundLead({ editedCompany: "Orbit", editedName: "Robin Orbit" }),
    },
    {
      because: "the name is shown differently but the profile stays",
      body: { name: "Kim Comet" },
      lead: foundLead({ editedLinkedinUrl: LINKEDIN }),
    },
    {
      because: "the company is written in another way",
      body: { company: "Orbit, Inc." },
      lead: foundLead({ editedCompany: "Orbit", editedName: "Robin Orbit" }),
    },
    {
      because: "nothing about who they are changed",
      body: { email: "robin@orbit.example", position: "Owner" },
      lead: foundLead({ editedLinkedinUrl: LINKEDIN }),
    },
  ])("keeps the found person when $because", ({ body, lead }) => {
    expect(contactEditOf(lead, body).data).not.toHaveProperty("contactPersonId");
  });
});

describe("canTypeCompany", () => {
  it.each([
    { expected: true, known: "nothing", lead: newLead() },
    {
      expected: true,
      known: "a company that a member typed",
      lead: newLead({ editedCompany: "Quill" }),
    },
    {
      expected: false,
      known: "the employer of the person",
      lead: newLead({ person: newPerson({ company: "Orbit" }) }),
    },
    {
      expected: false,
      known: "the company of the post, also below a typed one",
      lead: newLead({
        editedCompany: "Quill",
        topSignal: newStoredSignal({ companyName: "Orbit" }),
      }),
    },
    {
      expected: false,
      known: "the company it was found by",
      lead: newLead({ personKey: "https://linkedin.com/company/orbit" }),
    },
    {
      expected: false,
      known: "the employer of the found person",
      lead: foundLead({ editedLinkedinUrl: LINKEDIN }),
    },
    {
      expected: true,
      known: "a found person at the typed company",
      lead: foundLead({ editedCompany: "Orbit", editedName: "Robin Orbit" }),
    },
  ])("answers $expected for a lead with $known", ({ expected, lead }) => {
    expect(canTypeCompany(lead, undefined)).toBe(expected);
  });
});
