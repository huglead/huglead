import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { authorWords, engagementReason } from "../../../../src/engine/sources/engagement.js";
import { employeeWording } from "../../../../src/engine/sources/linkedin-engager.js";

const JANE = { name: "Jane Doe", role: "VP Sales" };
const POST = "Forecasts are guesses until the notes are in.";
const LONG_ROLE =
  "Vice President of Strategic Revenue Partnerships and Customer Growth, Europe and the Americas";

interface Case {
  company?: string;
  employee?: typeof JANE | { name: string; role: string | null };
  post?: string;
  words?: string;
}

/** What is stored about somebody who commented, or without words who reacted. */
function signalOf({ company = "Orbit", employee = JANE, post = POST, words }: Case) {
  const { comment, externalId, kind, reaction } = employeeWording(
    { content: post },
    employee,
    company,
  );
  const [id, text] =
    words === undefined ? ["reaction:1:2", reaction] : ["comment:1", comment(words)];

  return { externalId: externalId(id), kind, text };
}

describe("somebody who engaged with a post by a competitor's employee", () => {
  it("is described with the person, the competitor, their own words and the post", () => {
    expect(signalOf({ words: "We gave up on ours.\n\nToo slow." })).toEqual({
      externalId: "comment:1:employee",
      kind: "engaging",
      text: `Commented on a post by Jane Doe, VP Sales at Orbit\n\nWe gave up on ours.\n\nToo slow.\n\nThe post: ${POST}`,
    });
    expect(signalOf({})).toEqual({
      externalId: "reaction:1:2:employee",
      kind: "engaging",
      text: `Reacted to a post by Jane Doe, VP Sales at Orbit\n\nThe post: ${POST}`,
    });
  });

  it.each<[string, Case, string]>([
    [
      "their words for a comment",
      { words: "We gave up on ours." },
      "Commented on a post by Jane Doe, VP Sales at Orbit: \u201CWe gave up on ours.\u201D",
    ],
    [
      "the post for a reaction",
      {},
      `Reacted to a post by Jane Doe, VP Sales at Orbit: \u201C${POST}\u201D`,
    ],
    [
      "both names without a long role",
      { employee: { ...JANE, role: LONG_ROLE } },
      `Reacted to a post by Jane Doe of Orbit: \u201C${POST}\u201D`,
    ],
    [
      "both names without a known role",
      { employee: { ...JANE, role: null }, post: "Notes first" },
      "Reacted to a post by Jane Doe of Orbit: \u201CNotes first\u201D",
    ],
    [
      "nothing after a comment that is only a picture",
      { words: " " },
      "Commented on a post by Jane Doe, VP Sales at Orbit",
    ],
  ])("gives as the reason %s", (_, data, reason) => {
    expect(engagementReason(signalOf(data))).toBe(reason);
  });

  it("holds only their own words to be theirs, whatever the post looks like", () => {
    const post = "First.\n\nThe post: second.\n \nYour post: third.";

    expect(authorWords(signalOf({ post }))).toBe("");
    expect(authorWords(signalOf({ post, words: "Fine\n\nThe post: mine" }))).toBe(
      "Fine\n\nThe post: mine",
    );
  });

  it("names both in 140 characters, however long or odd the names and texts are", () => {
    const text = fc.string({
      unit: fc.constantFrom("a", "b", " ", "\n", ",", "\u{1F680}", "www."),
      maxLength: 400,
      size: "max",
    });
    const name = text.map((rest) => `Jane ${rest}`);

    fc.assert(
      fc.property(
        fc.record({ company: name, name, post: text, role: fc.option(text) }),
        fc.option(text, { nil: undefined }),
        ({ company, name: author, post, role }, words) => {
          const reason = engagementReason(
            signalOf({ company, employee: { name: author, role }, post, words }),
          );

          expect(reason).toMatch(/^(?:Commented on|Reacted to) a post by Jane.* (?:at|of) Jane/);
          expect(reason.length).toBeLessThanOrEqual(140);
          expect(reason).not.toMatch(/www\.|\n/);
          expect(reason.isWellFormed()).toBe(true);
        },
      ),
    );
  });
});
