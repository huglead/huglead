import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { externalImageSrc } from "../../src/utils/external-image.util.js";

describe("externalImageSrc", () => {
  it("takes any picture of a source that is allowed there, and of no other", () => {
    fc.assert(
      fc.property(fc.webPath(), (path) => {
        const logo = `https://media.brand.dev${path}`;

        expect(externalImageSrc(logo, ["brand"])).toBe(new URL(logo).href);
        expect(externalImageSrc(logo, ["linkedin", "brand"])).toBe(new URL(logo).href);
        expect(externalImageSrc(logo, ["linkedin"])).toBeNull();
      }),
    );
  });

  it("answers nothing, or an https address on that host, whatever it gets", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.webUrl(), fc.webUrl({ validSchemes: ["http"] })),
        (image) => {
          const src = externalImageSrc(image, ["brand"]);

          expect(src === null || new URL(src).origin === "https://media.brand.dev").toBe(true);
        },
      ),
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
