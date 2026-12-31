import { errors, httpStatus } from "@huglead/shared/constants";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  contactEditsOf,
  contactFieldsOf,
  type ContactFormOpener,
  firstContactFieldOf,
  refusedProfilesOf,
  suggestedTextsOf,
} from "../../src/lib/contact-form";
import { contactFixture, leadDetailsFixture } from "../support/lead-preview-fixture";

const LINKEDIN = "https://linkedin.com/in/robin-orbit";
const X = "https://x.com/robin_orbit";
const EMAIL = "robin@orbit.example";
const NO_PROFILES = { linkedin: null, reddit: null, x: null };
const ON_LINKEDIN: Partial<LeadDetailsDto> = {
  profiles: { ...NO_PROFILES, linkedin: { url: LINKEDIN, username: "robin-orbit" } },
};

function suggesting(suggestedProfileUrl: string, lead: Partial<LeadDetailsDto> = {}) {
  return leadDetailsFixture({ contact: contactFixture({ suggestedProfileUrl }), ...lead });
}

describe("contactFieldsOf", () => {
  it("asks for the company only where Huglead knows none", () => {
    const known = ["name", "position", "location", "email", "linkedinUrl", "xUrl"];
    const canTypeCompany = contactFixture({ canTypeCompany: true });

    expect(contactFieldsOf(leadDetailsFixture())).toEqual(known);
    expect(contactFieldsOf(leadDetailsFixture({ contact: canTypeCompany }))).toEqual(
      known.toSpliced(2, 0, "company"),
    );
  });
});

describe("firstContactFieldOf", () => {
  it.each<[ContactFormOpener, Partial<LeadDetailsDto>, string]>([
    ["edit", {}, "name"],
    ["add_email", {}, "email"],
    ["add_details", {}, "linkedinUrl"],
    ["add_details", ON_LINKEDIN, "name"],
  ])("starts after %s on a lead with %j on %s", (opener, lead, field) => {
    expect(firstContactFieldOf(leadDetailsFixture(lead), opener)).toBe(field);
  });
});

describe("suggestedTextsOf", () => {
  it("puts a profile from the bio in the field of its network, only for somebody who adds details", () => {
    expect(suggestedTextsOf(suggesting(LINKEDIN), "add_details")).toEqual({
      linkedinUrl: "linkedin.com/in/robin-orbit",
    });
    expect(suggestedTextsOf(suggesting(X, ON_LINKEDIN), "add_details")).toEqual({
      xUrl: "x.com/robin_orbit",
    });
    expect(suggestedTextsOf(suggesting(LINKEDIN), "edit")).toEqual({});
    expect(suggestedTextsOf(suggesting(LINKEDIN), "add_email")).toEqual({});
  });

  it("never replaces a profile that is known", () => {
    const kim = "https://linkedin.com/in/kim-comet";

    expect(suggestedTextsOf(suggesting(kim, ON_LINKEDIN), "add_details")).toEqual({});
    expect(suggestedTextsOf(leadDetailsFixture(), "add_details")).toEqual({});
  });
});

describe("contactEditsOf", () => {
  const { edited } = contactFixture();
  const lead = leadDetailsFixture({
    ...ON_LINKEDIN,
    contact: contactFixture({ edited: { ...edited, location: "Lisbon, Portugal" }, email: EMAIL }),
  });

  it("collects only what changed, and puts back Huglead's own for an emptied value", () => {
    expect(contactEditsOf(lead, {})).toEqual({ changes: {}, problems: {} });
    expect(
      contactEditsOf(lead, {
        email: ` ${EMAIL} `,
        location: "",
        name: "Robin Quill",
        xUrl: "@robin_orbit",
      }),
    ).toEqual({
      changes: { location: null, name: "Robin Quill", xUrl: X },
      problems: {},
    });
  });

  it("names every field with a problem, one that empties what Huglead found included", () => {
    expect(
      contactEditsOf(lead, { email: "abc", linkedinUrl: "", location: "Porto" }).problems,
    ).toEqual({
      email: "Enter a valid email",
      linkedinUrl: "Enter a LinkedIn profile, like linkedin.com/in/name",
    });
  });

  it("leaves out a company that Huglead has found by now", () => {
    expect(contactEditsOf(lead, { company: "Quill" })).toEqual({ changes: {}, problems: {} });
  });
});

describe("refusedProfilesOf", () => {
  const refusal = new ApiError(errors.PROFILE_UNAVAILABLE, httpStatus.BAD_REQUEST);

  it("puts the refusal under the profiles that were sent", () => {
    const text = "This profile can't be added.";

    expect(refusedProfilesOf(refusal, { name: "Robin", xUrl: X })).toEqual({ xUrl: text });
    expect(refusedProfilesOf(refusal, { linkedinUrl: null, xUrl: X })).toEqual({ xUrl: text });
    expect(refusedProfilesOf(refusal, { linkedinUrl: LINKEDIN, xUrl: X })).toEqual({
      linkedinUrl: text,
      xUrl: text,
    });
  });

  it("has nothing to say about another failure", () => {
    expect(refusedProfilesOf(new Error("Offline"), { linkedinUrl: LINKEDIN })).toEqual({});
  });
});
