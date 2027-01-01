import { errors, httpStatus } from "@huglead/shared/constants";
import type { ContactSearchState, LeadDetailsDto } from "@huglead/shared/dtos";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  contactChangeOf,
  contactErrorOf,
  type ContactField,
  contactSlotOf,
  contactTextOf,
  emailNoteOf,
  knownEmailsOf,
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

describe("contactSlotOf", () => {
  const SITE = { email: "hello@orbit.example", url: "https://orbit.example/" };
  const COMPANY_ONLY = contactFixture({ isCompanyOnly: true });

  it.each([
    ["available", "find", "Find email", "Find email for Robin Orbit"],
    ["searching", null, "Find email", "Searching\u2026"],
    ["no_email", "edit", "Not found", "No email found. Edit details."],
    ["not_found", "edit", "Not found", "No contact details found. Edit details."],
    ["wrong_person", "edit", "Not found", "We haven't found the right person yet. Edit details."],
    ["failed", "find", "Try again", "We couldn't search right now. Try again."],
    [
      "limit_reached",
      null,
      "Find email",
      "You've reached this month's limit for contact searches.",
    ],
    ["needs_details", "edit", "Add", "We know too little to search. Add details."],
    ["not_offered", "edit", "Add", "Reddit doesn't show who this is. Add details."],
  ] as const)("draws %s as %s, %s: %s", (state, action, label, hint) => {
    expect(contactSlotOf(searching(state))).toMatchObject({ action, hint, label });
  });

  it("asks for a person while only the company is known", () => {
    const company = { company: "Orbit", contact: COMPANY_ONLY, name: "Orbit" };

    expect(contactSlotOf(searching("available", company))).toMatchObject({
      hint: "Find person at Orbit",
      icon: "company",
      label: "Find person",
      shortLabel: "Find",
    });
    expect(contactSlotOf(searching("not_found", company))?.hint).toBe(
      "No contact person found. Edit details.",
    );
    expect(contactSlotOf(searching("available", { ...company, company: null }))?.hint).toBe(
      "Find person at Orbit",
    );
    expect(contactSlotOf(searching("needs_details", company))?.icon).toBe("add");
  });

  it.each([
    ["somebody typed a detail", { edited: { ...NOTHING_TYPED, name: "Robin Orbit" } }],
    ["a person was found", { foundFrom: "added_details" as const }],
    ["their site gives an address", { site: SITE }],
  ])("no longer says that Reddit hides them once %s", (_, known) => {
    expect(contactSlotOf(searching("not_offered", { contact: contactFixture(known) }))?.hint).toBe(
      "Add details.",
    );
  });

  it("still calls somebody unknown when only a location was typed", () => {
    const contact = contactFixture({ edited: { ...NOTHING_TYPED, location: "Lisbon, Portugal" } });

    expect(contactSlotOf(searching("not_offered", { contact }))?.text).toBe(
      "Reddit doesn't show who this is.",
    );
  });

  it.each(["not_found", "no_email"] as const)(
    "doesn't deny the address of their site after %s",
    (state) => {
      expect(
        contactSlotOf(searching(state, { contact: contactFixture({ site: SITE }) }))?.text,
      ).toBe("No personal email found.");
    },
  );

  const states = fc.constantFrom<ContactSearchState | null>(
    null,
    "available",
    "failed",
    "limit_reached",
    "needs_details",
    "no_email",
    "not_found",
    "not_offered",
    "searching",
    "wrong_person",
  );
  const contacts = fc.record({
    isCompanyOnly: fc.boolean(),
    site: fc.constantFrom(null, SITE),
  });

  it("never offers a search for a known email, for Reddit, or where the api wants none", () => {
    fc.assert(
      fc.property(states, contacts, fc.option(fc.emailAddress()), (state, known, email) => {
        const contact = contactFixture({ ...known, email });
        const slot = contactSlotOf(searching(state, { contact }));

        if (email !== null || state === null) {
          expect(slot).toBeNull();
        }

        if (state === "not_offered") {
          expect(slot?.action).not.toBe("find");
        }
      }),
    );
  });

  it("always speaks its own words and the whole hint", () => {
    fc.assert(
      fc.property(states, contacts, fc.string({ minLength: 1 }), (state, known, name) => {
        const slot = contactSlotOf(searching(state, { contact: contactFixture(known), name }));

        if (slot !== null) {
          expect(slot.name).toContain(slot.label);
          expect(slot.name).toContain(slot.shortLabel);
          expect(slot.name).toContain(slot.hint);
        }
      }),
    );
  });
});

describe("emailNoteOf", () => {
  it.each([
    [null, "Acme", null],
    [{ kind: "company", name: "Acme" }, "Acme", null],
    [{ kind: "other_company", name: "globex.com" }, "Acme", "At globex.com, not Acme"],
    [{ kind: "other_company", name: "globex.com" }, null, "At globex.com"],
    [{ kind: "unconfirmed", name: "globex.com" }, "Acme", "At globex.com"],
    [{ kind: "mailbox", name: "gmail.com" }, "Acme", "Personal address"],
  ] as const)("says for %j on a lead at %s: %s", (emailAt, company, note) => {
    expect(emailNoteOf({ company, contact: contactFixture({ emailAt }) })).toBe(note);
  });
});

describe("knownEmailsOf", () => {
  const site = { email: "hello@orbit.example", url: "https://orbit.example/" };

  it("lists the lead's own address before the one of their site, each with whose it is", () => {
    const contact = contactFixture({
      email: "robin@gmail.com",
      emailAt: { kind: "mailbox", name: "gmail.com" },
      site,
    });

    expect(knownEmailsOf({ company: "Orbit", contact })).toEqual([
      { address: "robin@gmail.com", note: "Personal address" },
      { address: "hello@orbit.example", note: "From the site they shared, orbit.example" },
    ]);
  });

  it("lists only what is known", () => {
    expect(knownEmailsOf({ company: null, contact: contactFixture() })).toEqual([]);
    expect(knownEmailsOf({ company: null, contact: contactFixture({ site }) })).toHaveLength(1);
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
