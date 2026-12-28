import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { openLicenseKey } from "../../../src/lib/license-key.js";
import { newLicenseSigner } from "../../helpers/license-keys.js";

const TERMS = {
  version: 1,
  licensee: "Acme Studio",
  issuedOn: "2026-03-01",
  expiresOn: "2027-03-01",
} as const;
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const signer = newLicenseSigner();
const licenseKey = signer.issue(TERMS);

function changedAt(key: string, index: number, character: string): string {
  return key.slice(0, index) + character + key.slice(index + 1);
}

describe("openLicenseKey", () => {
  it("reads the terms of a key that was signed for this public key", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1, unit: "grapheme" }), async (licensee) => {
        await expect(
          openLicenseKey(signer.issue({ ...TERMS, licensee }), signer.publicKey),
        ).resolves.toEqual({ ...TERMS, licensee });
      }),
    );
  });

  it("refuses a key in which any single character was changed", async () => {
    const changedCharacter = fc.oneof(
      { arbitrary: fc.constantFrom(...BASE64URL), weight: 4 },
      { arbitrary: fc.string({ maxLength: 1, minLength: 1, unit: "binary" }), weight: 1 },
    );
    const position = fc.oneof(
      { arbitrary: fc.double({ max: 1, min: 0, noNaN: true }), weight: 2 },
      { arbitrary: fc.constantFrom<"payload" | "signature">("payload", "signature"), weight: 1 },
    );

    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1 }),
        position,
        changedCharacter,
        async (licensee, place, character) => {
          const key = signer.issue({ ...TERMS, licensee });
          const lastOf = { payload: key.indexOf(".") - 1, signature: key.length - 1 };
          const index =
            typeof place === "string" ? lastOf[place] : Math.round(place * (key.length - 1));
          fc.pre(character !== key[index]);

          await expect(
            openLicenseKey(changedAt(key, index, character), signer.publicKey),
          ).rejects.toThrow();
        },
      ),
      { numRuns: 500 },
    );
  });

  it("refuses a key that was cut off anywhere", async () => {
    await fc.assert(
      fc.asyncProperty(fc.nat({ max: licenseKey.length - 1 }), async (length) => {
        await expect(
          openLicenseKey(licenseKey.slice(0, length), signer.publicKey),
        ).rejects.toThrow();
      }),
    );
  });

  it.each([
    ["signed by somebody else", newLicenseSigner().issue(TERMS)],
    ["with a third part", `${licenseKey}.${licenseKey}`],
    ["of another version", signer.sign(JSON.stringify({ ...TERMS, version: 2 }))],
    ["that ends on no real day", signer.issue({ expiresOn: "2027-02-29" })],
    ["for nobody", signer.issue({ licensee: "" })],
    ["with other content", signer.sign("Acme Studio")],
  ])("refuses a key %s", async (_case, key) => {
    await expect(openLicenseKey(key, signer.publicKey)).rejects.toThrow();
  });

  it.each([
    ["is empty, as it ships", ""],
    ["is no Ed25519 key", "Zm9v"],
  ])("refuses every key when the public key %s", async (_case, publicKey) => {
    await expect(openLicenseKey(licenseKey, publicKey)).rejects.toThrow();
  });
});
