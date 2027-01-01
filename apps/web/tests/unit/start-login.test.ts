// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { noteLogin, wasStarting } from "../../src/lib/start-login";

afterEach(() => sessionStorage.clear());

describe("a login on the way to the start of a sequence", () => {
  it("is known for that campaign only, until another login begins elsewhere", () => {
    expect(wasStarting("one")).toBe(false);

    noteLogin("one", true);
    expect(wasStarting("one")).toBe(true);
    expect(wasStarting("two")).toBe(false);

    noteLogin("one", false);
    expect(wasStarting("one")).toBe(false);
  });
});
