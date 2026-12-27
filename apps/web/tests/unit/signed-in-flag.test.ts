// @vitest-environment happy-dom
import fc from "fast-check";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportError } from "../../src/lib/error-reporting";
import { saveSignedIn, SIGNED_IN_ATTRIBUTE, signedInScript } from "../../src/lib/signed-in-flag";

vi.mock("../../src/lib/error-reporting");

const root = document.documentElement;

afterEach(() => {
  vi.unstubAllGlobals();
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

  it("reports nothing for a signed-out visitor whose browser blocks storage", () => {
    vi.stubGlobal("localStorage", {
      removeItem: () => {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });

    saveSignedIn(false);

    expect(reportError).not.toHaveBeenCalled();
  });
});
