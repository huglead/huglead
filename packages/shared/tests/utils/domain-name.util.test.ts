import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readDomainName } from "../../src/utils/domain-name.util.js";

const label = fc
  .stringMatching(/^[a-z\d](?:[a-z\d-]{0,20}[a-z\d])?$/)
  .filter((text) => text.slice(2, 4) !== "--");

describe("readDomainName", () => {
  it("adds .com to a bare name and keeps one that is there, in lower case", () => {
    fc.assert(
      fc.property(label, (name) => {
        const expected = { name: `${name}.com`, problem: null };

        expect(readDomainName(` ${name.toUpperCase()} `)).toEqual(expected);
        expect(readDomainName(`${name}.com`)).toEqual(expected);
      }),
    );
  });

  it.each(["frontfern.io", "frontfern.co.uk", "frontfern.", "front fern.net"])(
    "takes no other ending than .com: %s",
    (text) => {
      expect(readDomainName(text)).toEqual({ name: null, problem: "ending" });
    },
  );

  it.each([
    "",
    ".com",
    "front fern",
    "front_fern",
    "-frontfern",
    "frontfern-",
    "www.frontfern.com",
    "frontfärn",
    "xn--frontfrn-4za.com",
    "a".repeat(64),
  ])("takes only letters, numbers and hyphens: %s", (text) => {
    expect(readDomainName(text)).toEqual({ name: null, problem: "characters" });
  });
});
