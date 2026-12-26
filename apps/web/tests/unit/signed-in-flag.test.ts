// @vitest-environment happy-dom
import fc from "fast-check";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { saveSignedIn, SIGNED_IN_ATTRIBUTE, signedInScript } from "../../src/lib/signed-in-flag";

const root = document.documentElement;

afterEach(() => {
  localStorage.clear();
  root.removeAttribute(SIGNED_IN_ATTRIBUTE);
});

describe("the signed-in flag", () => {
  it("marks <html> at once, and again before the next page's first paint, as last saved", () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1 }), (answers) => {
        answers.forEach(saveSignedIn);
        const isSignedIn = answers.at(-1);
        expect(root.hasAttribute(SIGNED_IN_ATTRIBUTE)).toBe(isSignedIn);

        root.removeAttribute(SIGNED_IN_ATTRIBUTE);
        runInNewContext(signedInScript, { document, localStorage });
        expect(root.hasAttribute(SIGNED_IN_ATTRIBUTE)).toBe(isSignedIn);
      }),
    );
  });
});
