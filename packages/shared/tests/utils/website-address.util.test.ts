import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { productLimits } from "../../src/constants/product.constant.js";
import { canBePublicAddress } from "../../src/utils/own-account.util.js";
import { addressWithoutWww, websiteAddress } from "../../src/utils/website-address.util.js";

const PIECES = [
  "https://",
  "HTTP://",
  "ftp://",
  "://",
  "/",
  "\\",
  "?",
  "#",
  "@",
  ":8080",
  " ",
  "\n",
  "WWW.",
  "Acme.example",
  "m\u00fcller.example",
  "localhost",
  "Pricing",
  "%2F",
] as const;

const TypedArb = fc.oneof(
  fc.array(fc.constantFrom(...PIECES), { maxLength: 8 }).map((parts) => parts.join("")),
  fc.webUrl({ withFragments: true, withQueryParameters: true }),
  fc.string(),
);

describe("websiteAddress", () => {
  it("changes nothing in an address it already cleaned, and accepts only what can be a public website", () => {
    fc.assert(
      fc.property(TypedArb, (typed) => {
        const address = websiteAddress(typed);

        if (address === null) {
          return;
        }

        expect(websiteAddress(address)).toBe(address);
        expect(canBePublicAddress(address)).toBe(true);
        expect(address.length).toBeLessThanOrEqual(productLimits.website.MAX_LENGTH);
        expect(address).not.toMatch(/^https?:|[?#]|[\s/]$/iu);
      }),
    );
  });

  it.each([
    ["https://www.acme.example/pricing?ref=x", "www.acme.example/pricing"],
    ["  HTTP://WWW.Acme.example:8080/About/Us/#team ", "www.acme.example:8080/About/Us"],
    ["sites.google.com/view/acme", "sites.google.com/view/acme"],
    ["acme.example/", "acme.example"],
    ["//acme.example", "acme.example"],
  ])("reads %j as %j", (typed, address) => {
    expect(websiteAddress(typed)).toBe(address);
  });

  it.each([
    null,
    undefined,
    "",
    "https://",
    "acme",
    "localhost",
    "a@b.example",
    "javascript:alert(1)",
    "ftp://acme.example",
  ])("refuses %j", (typed) => {
    expect(websiteAddress(typed)).toBeNull();
  });

  it("takes an address up to the length limit, whatever the query adds to it", () => {
    const longest = "acme.example/".padEnd(productLimits.website.MAX_LENGTH, "a");

    expect(websiteAddress(`https://${longest}?ref=x`)).toBe(longest);
    expect(websiteAddress(`${longest}a`)).toBeNull();
  });
});

describe("addressWithoutWww", () => {
  it.each([
    ["www.acme.example/pricing", "acme.example/pricing"],
    ["www.acme.example:8080", "acme.example:8080"],
    ["acme.example/www.html", "acme.example/www.html"],
    ["www.com/a.b", "www.com/a.b"],
  ])("shows %j as %j", (address, shown) => {
    expect(addressWithoutWww(address)).toBe(shown);
  });
});
