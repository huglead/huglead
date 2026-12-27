import { describe, expect, it } from "vitest";
import {
  contactFormSchema,
  type ContactFormValues,
  contactFormValuesOf,
  hasSuggestedProfile,
  searchNeedsOf,
} from "../../src/lib/contact-form";
import { contactFixture, leadDetailsFixture } from "../support/lead-preview-fixture";

const LINKEDIN = "https://linkedin.com/in/robin-orbit";
const X = "https://x.com/robin_orbit";
const NOTHING_TYPED = contactFixture().edited;
const EMPTY: ContactFormValues = { company: "", name: "", profile: "" };

describe("the form for what a reader knows", () => {
  it("starts with what was typed before, else with the profile from the person's own bio", () => {
    const suggested = contactFixture({ suggestedProfileUrl: LINKEDIN });
    const typed = contactFixture({
      edited: { ...NOTHING_TYPED, company: "Orbit", name: "Robin Orbit", xUrl: X },
      suggestedProfileUrl: LINKEDIN,
    });

    expect(contactFormValuesOf(contactFixture())).toEqual(EMPTY);
    expect(contactFormValuesOf(suggested)).toEqual({
      ...EMPTY,
      profile: "linkedin.com/in/robin-orbit",
    });
    expect(hasSuggestedProfile(suggested)).toBe(true);
    expect(contactFormValuesOf(typed)).toEqual({
      company: "Orbit",
      name: "Robin Orbit",
      profile: "x.com/robin_orbit",
    });
    expect(hasSuggestedProfile(typed)).toBe(false);
  });

  it("reads one profile field for both networks", () => {
    const schema = contactFormSchema(contactFixture({ canTypeCompany: true }));

    expect(
      schema.parse({ company: "orbit.example", name: "Robin Orbit", profile: ` ${LINKEDIN} ` }),
    ).toEqual({ company: "orbit.example", linkedinUrl: LINKEDIN, name: "Robin Orbit" });
    expect(schema.parse({ ...EMPTY, profile: "x.com/Robin_Orbit" })).toEqual({
      company: null,
      name: null,
      xUrl: X,
    });
  });

  it.each([
    { edited: { linkedinUrl: LINKEDIN }, expected: { linkedinUrl: null }, profile: "" },
    { edited: { xUrl: X }, expected: { xUrl: null }, profile: "" },
    {
      edited: { xUrl: X },
      expected: { linkedinUrl: LINKEDIN, xUrl: null },
      profile: LINKEDIN,
    },
    { edited: { linkedinUrl: LINKEDIN, xUrl: X }, expected: { linkedinUrl: null }, profile: "" },
  ])(
    "replaces or clears only the address it showed: $expected",
    ({ edited, expected, profile }) => {
      const contact = contactFixture({ edited: { ...NOTHING_TYPED, ...edited } });

      expect(contactFormSchema(contact).parse({ ...EMPTY, profile })).toEqual({
        ...expected,
        name: null,
      });
    },
  );

  it("asks for a whole address, because a bare name could be on either network", () => {
    const schema = contactFormSchema(contactFixture({ canTypeCompany: true }));
    const { error } = schema.safeParse({
      company: "https://x.com/orbit",
      name: "",
      profile: "robin-orbit",
    });

    expect(error?.issues.map(({ message, path }) => [path[0], message])).toEqual([
      ["company", "Enter a name or website, like Acme or acme.com"],
      ["profile", "Enter the whole address, like linkedin.com/in/name or x.com/name"],
    ]);
  });
});

describe("searchNeedsOf", () => {
  const everything = "A LinkedIn profile is enough. Or a full name with a company or X profile.";
  const onlyName = "A LinkedIn profile or a full name is enough.";
  const profiles = { linkedin: null, reddit: null, x: { url: X, username: "robin_orbit" } };

  it.each([
    ["nothing", { contact: contactFixture({ canTypeCompany: true }) }, everything],
    ["the company", {}, onlyName],
    ["the X profile", { contact: contactFixture({ canTypeCompany: true }), profiles }, onlyName],
  ])("names what is still missing when Huglead knows %s", (_, lead, needs) => {
    expect(searchNeedsOf(leadDetailsFixture({ contactSearch: "needs_details", ...lead }))).toBe(
      needs,
    );
  });

  it("asks for something new after nobody was found", () => {
    expect(searchNeedsOf(leadDetailsFixture({ contactSearch: "not_found" }))).toBe(everything);
  });

  it("asks for no company once a wrong person was taken off one", () => {
    const contact = contactFixture({ isCompanyOnly: true });

    expect(searchNeedsOf(leadDetailsFixture({ contact, contactSearch: "wrong_person" }))).toBe(
      onlyName,
    );
  });
});
