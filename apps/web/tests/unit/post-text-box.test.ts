// @vitest-environment happy-dom
import { contentLimits } from "@huglead/shared/constants";
import { xPostLength } from "@huglead/shared/utils";
import * as fc from "fast-check";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { PostTextBox } from "../../src/components/content/PostTextBox";
import { mount, unmountAll } from "../support/dom";

afterEach(() => {
  unmountAll();
});

function shownCount(value: string): { isMarked: boolean; text: string | null | undefined } {
  const box = mount(
    createElement(PostTextBox, {
      isFresh: false,
      network: "x",
      storyLink: "Story link",
      text: {
        area: { onBlur: vi.fn(), onFocus: vi.fn(), onPointerDown: vi.fn() },
        change: vi.fn(),
        isFailing: false,
        status: "idle",
        value,
      },
    }),
  );
  const count = document.getElementById(
    box.querySelector("textarea")?.getAttribute("aria-describedby") ?? "",
  );
  const shown = {
    isMarked: count?.className.includes("text-danger") === true,
    text: count?.textContent,
  };
  unmountAll();

  return shown;
}

it("shows the count the API refuses an X post by, for any text", () => {
  const piece = fc.oneof(
    fc.string({ unit: "grapheme" }),
    fc.string({ maxLength: 40, minLength: 20 }),
    fc.webUrl(),
    fc.constantFrom("日本語", "👨‍👩‍👧‍👦", "clinictimes.com", "\n\n", "é"),
  );

  fc.assert(
    fc.property(fc.array(piece, { maxLength: 12 }), (pieces) => {
      const text = pieces.join(" ");
      const length = xPostLength(text);

      expect(shownCount(text)).toEqual({
        isMarked: length > contentLimits.MAX_X_POST_LENGTH,
        text: `${String(length)}/280`,
      });
    }),
  );
});
