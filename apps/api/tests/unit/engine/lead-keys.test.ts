import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { searchable } from "../../../src/engine/lead-keys.js";

describe("searchable", () => {
  it.each([
    ["Uğur Karaman", "ugur karaman"],
    ["İPEK IŞIK", "ipek isik"],
    ["ışık", "isik"],
    ["Łukasz Żółć", "lukasz zolc"],
    ["Søren Æbelø", "soren aebelo"],
    ["Straße, STRASSE", "strasse, strasse"],
    ["  O'Neil\n& \tSons ", "o'neil & sons"],
    ["100%_done 🔥", "100%_done 🔥"],
    ["ΝΙΚΟΣ", "νικοσ"],
    ["김민준", "김민준"],
  ])("reads %j as %j", (text, plain) => {
    expect(searchable(text)).toBe(plain);
  });

  it("leaves what it returned as it is", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme" }), (text) => {
        expect(searchable(searchable(text))).toBe(searchable(text));
      }),
    );
  });
});
