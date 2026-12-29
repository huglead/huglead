import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { linkedinMember } from "../../src/utils/linkedin-member.util.js";

describe("the member behind a LinkedIn profile", () => {
  it.each([
    ["https://linkedin.com/in/odalys-renner", "odalys-renner"],
    ["https://www.linkedin.com/in/odalys-renner/", "odalys-renner"],
    ["https://de.linkedin.com/in/odalys?trk=people", "odalys"],
    ["https://linkedin.com/in/ACoAABcDeF-g_1", "ACoAABcDeF-g_1"],
    ["https://linkedin.com/in/jos%C3%A9-garc%C3%ADa", "josé-garcía"],
    ["https://linkedin.com/in/josé-garcía", "josé-garcía"],
    ["https://linkedin.com/in/meike", "meike"],
  ])("is read from %s", (address, expected) => {
    expect(linkedinMember(address)).toBe(expected);
  });

  it.each([
    ["the caller's own shortcut", "https://linkedin.com/in/me"],
    ["the caller's own shortcut in capitals", "https://linkedin.com/in/ME/"],
    ["a company", "https://linkedin.com/company/orbit"],
    ["a page below a profile", "https://linkedin.com/in/odalys/recent-activity"],
    ["a name with a slash in it", "https://linkedin.com/in/odalys%2Fposts"],
    ["a name that can't be decoded", "https://linkedin.com/in/odalys%E9"],
    ["no name", "https://linkedin.com/in/"],
    ["another site", "https://x.com/in/odalys"],
    ["a site that only looks like LinkedIn", "https://linkedin.com.evil.example/in/odalys"],
    ["another scheme", "ftp://linkedin.com/in/odalys"],
    ["no address", "odalys"],
  ])("isn't read from %s", (_what, address) => {
    expect(linkedinMember(address)).toBeNull();
  });

  // Invariant: whoever an address names is the one that is asked for, whatever letters the name has.
  it("comes back out of its own address", () => {
    fc.assert(
      fc.property(
        fc
          .string({ minLength: 1, unit: "grapheme" })
          .filter((name) => !name.includes("/") && !/^(?:me|\.{1,2})$/i.test(name)),
        (name) => {
          const address = `https://linkedin.com/in/${encodeURIComponent(name)}`;
          expect(linkedinMember(address)).toBe(name);
        },
      ),
    );
  });
});
