import { describe, expect, it } from "vitest";
import { isOwnInstallation } from "../../src/utils/installation.util.js";

describe("isOwnInstallation", () => {
  it.each([
    ["https://huglead.com", true],
    ["https://HUGLEAD.com/", true],
    ["http://localhost:26440", true],
    ["https://leads.acme.example", false],
    ["https://huglead.acme.example", false],
    ["https://huglead.com.acme.example", false],
    ["https://staging.huglead.com", false],
    ["http://127.0.0.1:26440", false],
  ])("tells from the address %s that it is ours: %s", (appUrl, isOurs) => {
    expect(isOwnInstallation(appUrl)).toBe(isOurs);
  });
});
