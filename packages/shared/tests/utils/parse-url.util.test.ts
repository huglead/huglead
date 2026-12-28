import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { externalImageSrc } from "../../src/utils/external-image.util.js";
import { companyAddress } from "../../src/utils/own-account.util.js";
import { parseUrl } from "../../src/utils/parse-url.util.js";

const LOGO = "https://media.brand.dev/logo.png";

const address = fc.oneof(
  fc.webUrl({ withFragments: true, withQueryParameters: true }),
  fc.webPath(),
  fc.string(),
  fc.constantFrom("", "?a=b", "#a", "//rival.example", "https://", "https://two words.example"),
);
const base = fc.option(fc.oneof(fc.webUrl(), fc.constantFrom("", "/pricing")), { nil: undefined });

describe("parseUrl", () => {
  it("answers what URL.parse answers, with and without a base", () => {
    fc.assert(
      fc.property(address, base, (text, from) => {
        expect(parseUrl(text, from)?.href).toBe(URL.parse(text, from)?.href);
      }),
    );
  });
});

describe("in a browser without URL.parse", () => {
  const { parse } = URL;

  beforeEach(() => {
    Reflect.deleteProperty(URL, "parse");
  });

  afterEach(() => {
    Object.assign(URL, { parse });
  });

  it.each([
    ["rival.example/pricing", { domain: "rival.example", type: "website" }],
    ["https://two words.example", { type: "unusable" }],
    ["", null],
  ])("reads the company address %j", (text, expected) => {
    expect(companyAddress(text)).toEqual(expected);
  });

  it.each([
    [LOGO, LOGO],
    ["logo.png", null],
    ["", null],
  ])("reads the picture address %j", (image, expected) => {
    expect(externalImageSrc(image, ["brand"])).toBe(expected);
  });
});
