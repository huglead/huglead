import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  isSameAddress,
  isSameCompany,
  messageIdForms,
} from "../../../../src/engine/sending/mail-identity.js";

describe("the identity of a mail", () => {
  it("is one Message-ID with and without its brackets, or none", () => {
    fc.assert(
      fc.property(fc.emailAddress(), (id) => {
        expect(messageIdForms(id)).toEqual([id, `<${id}>`]);
        expect(messageIdForms(` <${id}> `)).toEqual(messageIdForms(id));
      }),
    );
    expect(messageIdForms(null)).toEqual([]);
  });

  it("is one address however it is written", () => {
    expect(isSameAddress(" <Tobin@Example.com>", "tobin@example.com")).toBe(true);
    expect(isSameAddress("tobin@example.com", "robin@example.com")).toBe(false);
  });

  it.each([
    ["ada@orbit.example", "Noor@Orbit.example", true],
    ["ada@orbit.example", "noor@eu.orbit.example", true],
    ["ada@eu.orbit.example", "noor@orbit.example", true],
    ["ada@orbit.example", "noor@notorbit.example", false],
    ["ada@gmail.com", "noor@gmail.com", false],
  ])("is at one company by its domain: %s and %s", (left, right, expected) => {
    expect(isSameCompany(left, right)).toBe(expected);
  });
});
