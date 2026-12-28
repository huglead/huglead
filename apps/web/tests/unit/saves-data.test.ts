import { afterEach, describe, expect, it, vi } from "vitest";
import { savesData } from "../../src/lib/saves-data";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("savesData", () => {
  it.each([
    ["the visitor turned Data Saver on", { connection: { saveData: true } }, true],
    ["Data Saver is off", { connection: { saveData: false } }, false],
    ["the browser does not tell, as in Safari and Firefox", {}, false],
  ])("when %s", (_case, navigator, expected) => {
    vi.stubGlobal("navigator", navigator);

    expect(savesData()).toBe(expected);
  });
});
