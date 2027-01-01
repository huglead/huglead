import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  linkedinPersonUrl,
  personProfileAt,
  xPersonUrl,
} from "../../src/utils/person-profile.util.js";

const ADA = "https://linkedin.com/in/ada-lovelace";
const ADA_ON_X = "https://x.com/ada_lovelace";

const typedTexts = fc.oneof(fc.string(), fc.webUrl(), fc.domain());

describe("a person's profile", () => {
  it.each([
    ["linkedin.com/in/ada-lovelace", ADA],
    [" https://www.LinkedIn.com/in/Ada-Lovelace/?trk=public ", ADA],
    ["https://de.linkedin.com/in/ada-lovelace/details/experience", ADA],
    ["Ada-Lovelace", ADA],
    ["linkedin.com/in/ACoAABcDeF", "https://linkedin.com/in/ACoAABcDeF"],
    ["josé-orbit", "https://linkedin.com/in/jos%c3%a9-orbit"],
    ["linkedin.com/in/jos%C3%A9-orbit", "https://linkedin.com/in/jos%c3%a9-orbit"],
    ["linkedin.com/in/50%-off", "https://linkedin.com/in/50%-off"],
    ["linkedin.com/company/acme", null],
    ["linkedin.com/in/a%2Fb-orbit", null],
    ["https://linkedin.com.evil.example/in/ada", null],
    ["https://evil.example/linkedin.com/in/ada", null],
    ["https://linkedin.com@evil.example/in/ada", null],
    ["javascript:linkedin.com/in/ada", null],
    ["ada@acme.example", null],
    ["ada.example", null],
    ["Ada Lovelace", null],
    ["ab", null],
    ["", null],
  ])("reads the LinkedIn profile %j", (text, expected) => {
    expect(linkedinPersonUrl(text)).toBe(expected);
  });

  it.each([
    ["@Ada_Lovelace", ADA_ON_X],
    ["ada_lovelace", ADA_ON_X],
    ["https://twitter.com/Ada_Lovelace?s=20", ADA_ON_X],
    ["https://x.com/home", null],
    ["https://x.com.evil.example/ada", null],
    ["linkedin.com/in/ada", null],
    ["", null],
  ])("reads the X profile %j", (text, expected) => {
    expect(xPersonUrl(text)).toBe(expected);
  });

  it.each([
    ["linkedin.com/in/ada-lovelace", { network: "linkedin", url: ADA }],
    ["https://x.com/ada_lovelace", { network: "x", url: ADA_ON_X }],
    ["ada-lovelace", null],
    ["@ada_lovelace", null],
    ["reddit.com/user/ada", null],
    ["linkedin.com/company/acme", null],
  ])("tells which network %j is from, and never guesses for a bare name", (text, expected) => {
    expect(personProfileAt(text)).toEqual(expected);
  });

  it("only ever answers an address on the network itself, which reads the same again", () => {
    fc.assert(
      fc.property(typedTexts, (text) => {
        for (const read of [linkedinPersonUrl, xPersonUrl]) {
          const url = read(text);

          if (url !== null) {
            expect(url).toMatch(/^https:\/\/(?:linkedin\.com\/in|x\.com)\/[^/]+$/);
            expect(read(url)).toBe(url);
          }
        }
      }),
    );
  });
});
