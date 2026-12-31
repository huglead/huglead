import { describe, expect, it } from "vitest";
import {
  EditLeadContactBodySchema,
  leadContactSchemas,
} from "../../src/validators/lead-contact.validator.js";

function problemsOf(body: object): string[] {
  const { error } = EditLeadContactBodySchema.safeParse(body);
  return error?.issues.map(({ message }) => message) ?? [];
}

describe("the contact details a member types", () => {
  it("stores tidy text and one address for each profile", () => {
    expect(
      EditLeadContactBodySchema.parse({
        company: "  Orbit \n Labs ",
        email: " robin@orbit.example ",
        linkedinUrl: "www.linkedin.com/in/Robin-Orbit/",
        location: " Lisbon,\n Portugal ",
        name: "Robin   Orbit",
        position: "Head of\tmoney",
        xUrl: "@Robin_Orbit",
      }),
    ).toEqual({
      company: "Orbit Labs",
      email: "robin@orbit.example",
      linkedinUrl: "https://linkedin.com/in/robin-orbit",
      location: "Lisbon, Portugal",
      name: "Robin Orbit",
      position: "Head of money",
      xUrl: "https://x.com/robin_orbit",
    });
  });

  it("tells a detail that is cleared from one that is left alone", () => {
    expect(EditLeadContactBodySchema.parse({ name: null })).toEqual({ name: null });
    expect(EditLeadContactBodySchema.parse({})).toEqual({});
  });

  it("shows an example when a profile or company can't be read", () => {
    expect(problemsOf({ linkedinUrl: "linkedin.com/company/acme" })).toEqual([
      "Enter a LinkedIn profile, like linkedin.com/in/name",
    ]);
    expect(problemsOf({ xUrl: "https://x.com/home" })).toEqual([
      "Enter an X profile, like x.com/name",
    ]);
    expect(problemsOf({ company: "https://x.com/acme" })).toEqual([
      "Enter a name or website, like Acme or acme.com",
    ]);
    expect(problemsOf({ email: "robin" })).toEqual(["Enter a valid email"]);
  });

  it.each([
    ["location", 200],
    ["name", 100],
    ["position", 200],
    ["company", 200],
  ] as const)("limits the %s to %i visible characters", (field, maxLength) => {
    const schema = leadContactSchemas[field];

    expect(schema.safeParse("n".repeat(maxLength)).success).toBe(true);
    expect(schema.safeParse("n".repeat(maxLength + 1)).success).toBe(false);
    expect(schema.safeParse(" \u200B ").success).toBe(false);
  });

  it("limits the email to 254 characters", () => {
    const label = "d".repeat(60);
    const longest = `${"r".repeat(63)}@${label}.${label}.${label}.example`;

    expect(longest).toHaveLength(254);
    expect(leadContactSchemas.email.safeParse(longest).success).toBe(true);
    expect(leadContactSchemas.email.safeParse(`r${longest}`).success).toBe(false);
  });
});
