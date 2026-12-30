import { describe, expect, it } from "vitest";
import { contentLimits } from "../../src/constants/content.constant.js";
import { postTextProblem } from "../../src/utils/post-text.util.js";

const { MAX_SAVED_TEXT_LENGTH, MAX_X_POST_LENGTH } = contentLimits;

describe("postTextProblem", () => {
  it.each(["linkedin", "x"] as const)("finds no words in an empty %s text", (network) => {
    expect(postTextProblem(network, "")).toEqual({ type: "empty" });
    expect(postTextProblem(network, " \n\t ")).toEqual({ type: "empty" });
    expect(postTextProblem(network, "Hello")).toBeNull();
  });

  it("counts X the way X does, and LinkedIn by its characters", () => {
    expect(postTextProblem("x", "a".repeat(MAX_X_POST_LENGTH))).toBeNull();
    expect(postTextProblem("x", "a".repeat(MAX_X_POST_LENGTH + 3))).toEqual({
      over: 3,
      type: "too_long",
    });
    expect(postTextProblem("x", "時".repeat(141))).toEqual({ over: 2, type: "too_long" });

    const longest = "a".repeat(MAX_SAVED_TEXT_LENGTH.linkedin);
    expect(postTextProblem("linkedin", longest)).toBeNull();
    expect(postTextProblem("linkedin", `${longest}a`)).toEqual({ over: 1, type: "too_long" });
  });
});
