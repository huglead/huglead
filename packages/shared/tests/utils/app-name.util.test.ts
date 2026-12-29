import { describe, expect, it } from "vitest";
import { cleanAppName } from "../../src/utils/app-name.util.js";

describe("cleanAppName", () => {
  it("cuts a long name at 60 characters and drops characters that reorder or hide text", () => {
    expect(cleanAppName(`\u202EClaude\u200B${"x".repeat(100)}`)).toBe(`Claude${"x".repeat(54)}`);
  });

  it.each([null, undefined, "", " \u200B "])("finds no name in %j", (name) => {
    expect(cleanAppName(name)).toBeNull();
  });
});
