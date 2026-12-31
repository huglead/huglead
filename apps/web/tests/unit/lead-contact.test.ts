import { errors, httpStatus } from "@huglead/shared/constants";
import type { ContactSearchState, LeadDetailsDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  contactChangeOf,
  contactErrorOf,
  type ContactField,
  contactLineOf,
  contactTextOf,
  emailNoteOf,
  findContactLabel,
  foundNoteOf,
  siteNoteOf,
  writtenAddress,
} from "../../src/lib/lead-contact";
import { contactFixture, leadDetailsFixture } from "../support/lead-preview-fixture";

const NO_PROFILES = { linkedin: null, reddit: null, x: null };
const NOTHING_TYPED = contactFixture().edited;

function searching(
  contactSearch: ContactSearchState | null,
  lead: Partial<LeadDetailsDto> = {},
): LeadDetailsDto {
  return leadDetailsFixture({ contactSearch, ...lead });
}

describe("contactLineOf", () => {
  it.each([
    ["available", "find", null],
    ["searching", "searching", null],
    ["needs_details", "add_details", "We know too little to search."],
    ["not_found", "add_details", "No contact details found."],
    ["not_offered", "add_details", "Reddit doesn't show who this is."],
    ["wrong_person", "add_details", "We haven't found the right person yet."],
    ["no_email", null, "No email found."],
    ["failed", "retry", "We couldn't search right now."],
    ["limit_reached", null, "You've reached this month's limit for contact searches."],
  ] as const)("offers for %s: %s", (state, action, text) => {
    expect(contactLineOf(searching(state))).toEqual({ action, canAddEmail: true, text });
  });

  it.each([
    ["somebody typed a detail", { edited: { ...NOTHING_TYPED, name: "Robin Orbit" } }],
    ["a person was found", { foundFrom: "added_details" as const }],
    [
      "their site gives an address",
      { site: { email: "hello@orbit.example", url: "https://orbit.example/" } },
    ],
  ])("keeps both buttons but not the sentence on Reddit once %s", (_, known) => {
    expect(contactLineOf(searching("not_offered", { contact: contactFixture(known) }))).toEqual({
      action: "add_details",
      canAddEmail: true,
      text: null,
    });
  });

  it("still calls somebody unknown when only a location was typed", () => {
    const contact = contactFixture({ edited: { ...NOTHING_TYPED, location: "Lisbon, Portugal" } });

    expect(contactLineOf(searching("not_offered", { contact }))?.text).toBe(
      "Reddit doesn't show who this is.",
    );
  });

  it.each([
    ["not_found", "No personal email found."],
    ["no_email", "No personal email found."],
    ["failed", "We couldn't search right now."],
  ] as const)("doesn't deny the address of their site after %s: %s", (state, text) => {
    const site = { email: "hello@orbit.example", url: "https://orbit.example/" };
    expect(contactLineOf(searching(state, { contact: contactFixture({ site }) }))?.text).toBe(text);
  });

  it("asks for a person, and for no email, while only the company is known", () => {
    const contact = contactFixture({ isCompanyOnly: true });

    expect(findContactLabel(contact)).toBe("Find a person to contact");
    expect(findContactLabel(contactFixture())).toBe("Find contact details");
    expect(contactLineOf(searching("not_found", { contact }))).toEqual({
      action: "add_details",
      canAddEmail: false,
      text: "No contact person found.",
    });
    expect(contactLineOf(searching("wrong_person", { contact }))?.text).toBe(
      "We haven't found the right person yet.",
    );
  });

  it("offers nothing when an email is known, or no search is wanted", () => {
    const contact = contactFixture({ email: "robin@orbit.example" });

    expect(contactLineOf(searching("available", { contact }))).toBeNull();
    expect(contactLineOf(searching(null))).toBeNull();
  });
});

describe("emailNoteOf", () => {
  it.each([
    [null, "Acme", null],
    [{ kind: "company", name: "Acme" }, "Acme", "At Acme"],
    [{ kind: "other_company", name: "globex.com" }, "Acme", "At globex.com, not Acme"],
    [{ kind: "other_company", name: "globex.com" }, null, "At globex.com"],
    [{ kind: "unconfirmed", name: "globex.com" }, "Acme", "At globex.com"],
    [{ kind: "mailbox", name: "gmail.com" }, "Acme", "Personal address"],
  ] as const)("says for %j on a lead at %s: %s", (emailAt, company, note) => {
    expect(emailNoteOf({ company, contact: contactFixture({ emailAt }) })).toBe(note);
  });
});

describe("foundNoteOf", () => {
  it.each([
    [null, null, null],
    ["added_details", null, "Found from what you added."],
    ["company", null, "Found at this company."],
    ["name_and_company", null, "Found by name and company."],
    ["own_site", "orbit.example", "Found through their site, orbit.example."],
    ["own_site", "Orbit", "Found through their product, Orbit."],
  ] as const)("says how a person was found: %s, %s", (foundFrom, foundThrough, note) => {
    expect(foundNoteOf({ foundFrom, foundThrough })).toBe(note);
  });
});

describe("siteNoteOf", () => {
  it("says whose address it is", () => {
    const site = { email: "hello@orbit.example", url: "https://orbit.example/" };
    expect(siteNoteOf(site)).toBe("From the site they shared, orbit.example");
  });
});

describe("contactTextOf", () => {
  const lead = leadDetailsFixture({
    contact: contactFixture({
      edited: { ...NOTHING_TYPED, company: "Quill" },
      email: "robin@orbit.example",
    }),
    profiles: {
      ...NO_PROFILES,
      linkedin: { url: "https://www.linkedin.com/in/jos%C3%A9-orbit", username: "josé-orbit" },
      x: { url: "https://x.com/robin_orbit", username: "robin_orbit" },
    },
  });

  it.each<[ContactField, string]>([
    ["company", "Quill"],
    ["email", "robin@orbit.example"],
    ["linkedinUrl", "linkedin.com/in/josé-orbit"],
    ["location", "Lisbon, Portugal"],
    ["name", "Robin Orbit"],
    ["position", "Studio owner"],
    ["xUrl", "x.com/robin_orbit"],
  ])("starts the editor of the %s with what is shown", (field, text) => {
    expect(contactTextOf(lead, field)).toBe(text);
  });

  it("starts empty where nothing is known", () => {
    const unknown = leadDetailsFixture({
      hasPerson: false,
      location: null,
      name: "Orbit",
      role: null,
    });

    for (const field of [
      "company",
      "email",
      "linkedinUrl",
      "location",
      "name",
      "position",
      "xUrl",
    ] as const) {
      expect(contactTextOf(unknown, field)).toBe("");
    }
  });

  it("writes a bio in one line, and doesn't take it for a change", () => {
    const bio = leadDetailsFixture({ role: "Builds things.\n\nWrites  about it." });
    const text = contactTextOf(bio, "position");

    expect(text).toBe("Builds things. Writes about it.");
    expect(contactChangeOf(bio, "position", text)).toEqual({ changes: null, problem: null });
  });

  it("keeps an address that can't be decoded", () => {
    expect(writtenAddress("https://linkedin.com/in/robin%ff")).toBe("linkedin.com/in/robin%ff");
  });
});

describe("contactChangeOf", () => {
  const lead = leadDetailsFixture({
    contact: contactFixture({
      edited: { ...NOTHING_TYPED, name: "Robin Orbit" },
      email: "robin@orbit.example",
    }),
  });

  it("saves a tidy value, and nothing when it stays the same", () => {
    expect(contactChangeOf(lead, "name", " Rob  Orbit ")).toEqual({
      changes: { name: "Rob Orbit" },
      problem: null,
    });
    expect(contactChangeOf(lead, "linkedinUrl", "robin-orbit")).toEqual({
      changes: { linkedinUrl: "https://linkedin.com/in/robin-orbit" },
      problem: null,
    });
    expect(contactChangeOf(lead, "name", "Robin Orbit ")).toEqual({ changes: null, problem: null });
    expect(contactChangeOf(lead, "xUrl", "")).toEqual({ changes: null, problem: null });
  });

  it("puts back what was found when a typed value is emptied, and refuses to empty a found one", () => {
    expect(contactChangeOf(lead, "name", "")).toEqual({ changes: { name: null }, problem: null });
    expect(contactChangeOf(lead, "email", "")).toEqual({ problem: "Enter a valid email" });
  });

  it("shows an example for a wrong profile", () => {
    expect(contactChangeOf(lead, "linkedinUrl", "linkedin.com/company/orbit")).toEqual({
      problem: "Enter a LinkedIn profile, like linkedin.com/in/name",
    });
  });
});

describe("contactErrorOf", () => {
  it.each([
    [errors.PROFILE_UNAVAILABLE, httpStatus.BAD_REQUEST, "This profile can't be added."],
    [errors.CONFLICT, httpStatus.CONFLICT, "This lead just changed. Please try again."],
    [errors.INTERNAL_SERVER_ERROR, httpStatus.BAD_GATEWAY, "Couldn't save this. Please try again."],
  ])("explains %s", (code, status, text) => {
    expect(contactErrorOf(new ApiError(code, status))).toBe(text);
  });
});
