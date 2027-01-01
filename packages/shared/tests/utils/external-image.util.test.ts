import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { externalImageSrc, isSvgImage } from "../../src/utils/external-image.util.js";

const paths = fc.webPath();
const urls = fc.webUrl();

describe("externalImageSrc", () => {
  it("takes any picture of a source that is allowed there, and of no other", () => {
    fc.assert(
      fc.property(paths, (path) => {
        const logo = `https://media.brand.dev${path}`;

        expect(externalImageSrc(logo, ["brand"])).toBe(new URL(logo).href);
        expect(externalImageSrc(logo, ["linkedin", "brand"])).toBe(new URL(logo).href);
        expect(externalImageSrc(logo, ["linkedin"])).toBeNull();
      }),
    );
  });

  it("answers nothing, or an https address on a known host, whatever it gets", () => {
    const hosts = ["media.brand.dev", "media.licdn.com", "pbs.twimg.com"];
    const known = fc
      .tuple(fc.constantFrom("http", "https"), fc.constantFrom(...hosts), paths)
      .map(([scheme, host, path]) => `${scheme}://${host}${path}`);

    fc.assert(
      fc.property(fc.oneof(fc.string(), urls, known), (image) => {
        const src = externalImageSrc(image, ["brand", "linkedin", "x"]);
        const url = src === null ? null : new URL(src);

        expect(url === null || (url.protocol === "https:" && hosts.includes(url.host))).toBe(true);
        expect(src === null).toBe(!hosts.some((host) => image.startsWith(`https://${host}`)));
      }),
    );
  });

  it.each([
    null,
    undefined,
    "",
    "logo.png",
    "http://media.brand.dev/logo.png",
    "https://media.brand.dev:8443/logo.png",
    "https://media.brand.dev.evil.example/logo.png",
    "https://evil.example/https://media.brand.dev/logo.png",
    "https://media.brand.dev@evil.example/logo.png",
    "https://user:pass@media.brand.dev/logo.png",
    "blob:https://media.brand.dev/5d1c0f2e",
    `https://media.brand.dev/${"a".repeat(2048)}`,
  ])("has no picture at %j", (image) => {
    expect(externalImageSrc(image, ["brand", "linkedin"])).toBeNull();
  });
});

describe("isSvgImage", () => {
  it.each([
    ["https://media.brand.dev/logo.svg", true],
    ["https://media.brand.dev/logo.SVG?v=2", true],
    ["https://media.brand.dev/logo.png?from=logo.svg", false],
    ["https://media.brand.dev/svg", false],
    ["logo.svg", false],
  ])("says of %j: %s", (image, isSvg) => {
    expect(isSvgImage(image)).toBe(isSvg);
  });
});
