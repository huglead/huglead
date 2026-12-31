import { describe, expect, it } from "vitest";
import { personNameOf, typedNameOf } from "../../../src/engine/person-name.js";

describe("personNameOf", () => {
  it.each([
    ["Robin Vale", "Robin", "Vale"],
    ["Dr. Robin Vale, PhD, MBA", "Robin", "Vale"],
    ["Prof Dr Robin Vale Jr.", "Robin", "Vale"],
    ["🚀 Robin Vale (He/Him) | Growth", "Robin", "Vale"],
    ["Robin Vale \u{1F469}\u200D\u{1F4BB}", "Robin", "Vale"],
    ["Robin Vale \u{1F44B}\u{1F3FD}", "Robin", "Vale"],
    ['Robin "Rob" Vale - helping brands grow', "Robin", "Vale"],
    ["ROBIN VALE", "Robin", "Vale"],
    ["robin o'vale", "Robin", "O'Vale"],
    ["Jean-Luc van der Berg", "Jean-Luc", "van der Berg"],
    ["Zoë D’Angelo", "Zoë", "D’Angelo"],
    ["AJ Vale", "AJ", "Vale"],
    ["Robin", "Robin", null],
    ["Robin V.", "Robin", null],
    ["Robin Lee Vale", "Robin", null],
    ["Maria del Carmen García", "Maria", null],
    ["R. Vale", null, "Vale"],
  ])("reads %s", (text, first, last) => {
    expect(personNameOf(text)).toStrictEqual({ first, last });
  });

  it.each([
    null,
    undefined,
    "",
    "Dr.",
    "LinkedIn Member",
    "Vale, Robin",
    "Orbit | Growth agency",
    "robin_vale99",
    "Robin99 Vale",
    "王伟",
    "robin@orbit.example",
    "{first_name}",
  ])("finds no name in %s", (text) => {
    expect(personNameOf(text)).toStrictEqual({ first: null, last: null });
  });
});

describe("typedNameOf", () => {
  it.each([
    ["Robin Vale", "Robin", "Vale"],
    ["Robin Lee Vale", "Robin", "Vale"],
    ["Robin Q. Vale", "Robin", "Vale"],
    ["Jean-Luc van der Berg", "Jean-Luc", "van der Berg"],
    ["Robin", "Robin", null],
    ["Robin V.", "Robin", null],
    ["Robin Lee V.", "Robin", null],
    ["robin_vale99", null, null],
  ])("reads %s, and leaves out middle names", (text, first, last) => {
    expect(typedNameOf(text)).toStrictEqual({ first, last });
  });
});
