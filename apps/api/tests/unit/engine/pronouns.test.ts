import { describe, expect, it } from "vitest";
import { guessesGender } from "../../../src/engine/pronouns.js";

describe("guessesGender", () => {
  it.each([
    ["He asked in public.", "Robin", true],
    ["This is her own post.", null, true],
    ["She asked in public.", "Robin (they/them)", true],
    ["She asked in public.", "Robin (he/him)", true],
    ["He asked, and she answered.", "Robin (he/him)", true],
    ["He asked in public.", "Robin (He/Him)", false],
    ["She likes her tools.", "Studio owner | she/they", false],
    ["She asked in public.", "Robin (they/she)", false],
    ["Robin asked, so they read replies.", "Robin", false],
    ["Runs a hospital's HIS.", "Robin", false],
  ])("says whether %s guesses it for %s", (text, description, isGuess) => {
    expect(guessesGender(text, [null, description])).toBe(isGuess);
  });
});
