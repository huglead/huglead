import type { SequenceStep } from "@huglead/storage-values";
import { describe, expect, it } from "vitest";
import {
  newConnect,
  newEmail,
  newFollowUp,
  newMessage,
  newPlainStep,
} from "../../src/sequence/new-steps.js";
import { fitTexts, textRoleOf } from "../../src/sequence/texts.js";
import { waitNothing } from "../../src/sequence/waits.js";
import { templateProblem } from "../../src/utils/message-template.util.js";

const now = waitNothing();

const FIRST_MESSAGE = /your post sounded familiar\. How do you handle this/;
const FIRST_EMAIL = /Your post sounded familiar\. How do you handle this/;
const ALSO = /I also wrote to you on LinkedIn/;
const IDEA_MESSAGE = /with exactly this\. Want to see how it looks/;
const IDEA_EMAIL = /In case this got buried/;
const STORY = /ne more thing/;
const CLOSE_MESSAGE = /I'll leave it at this/;
const CLOSE_EMAIL = /I'll leave it here/;
const ANSWERED = /Good to hear from you/;

function textsOf(steps: readonly SequenceStep[]): string[] {
  return steps.flatMap((step) => ("text" in step ? [step.text] : []));
}

function sideOf(step: SequenceStep | undefined): SequenceStep[] {
  return step !== undefined && "side" in step ? step.side : [];
}

function expectFitted(steps: readonly SequenceStep[], wanted: readonly RegExp[]): void {
  const texts = textsOf(steps);

  expect(texts).toHaveLength(wanted.length);
  wanted.forEach((words, index) => expect(texts[index]).toMatch(words));
}

describe("fitTexts", () => {
  it("opens, brings an idea and closes", () => {
    expectFitted(fitTexts([newMessage(now)]), [FIRST_MESSAGE]);
    expectFitted(fitTexts([newMessage(now), newMessage(now)]), [FIRST_MESSAGE, IDEA_MESSAGE]);
    expectFitted(fitTexts([newMessage(now), newMessage(now), newMessage(now)]), [
      FIRST_MESSAGE,
      IDEA_MESSAGE,
      CLOSE_MESSAGE,
    ]);
    expectFitted(fitTexts([newEmail(now), newFollowUp(now), newFollowUp(now)]), [
      FIRST_EMAIL,
      IDEA_EMAIL,
      CLOSE_EMAIL,
    ]);
  });

  it("says in the first email that there was a message before", () => {
    expectFitted(fitTexts([newMessage(now), newEmail(now), newFollowUp(now), newFollowUp(now)]), [
      FIRST_MESSAGE,
      ALSO,
      IDEA_EMAIL,
      CLOSE_EMAIL,
    ]);
  });

  it("closes once nothing new is left to say", () => {
    const steps = Array.from({ length: 8 }, () => newMessage(now));

    expect(new Set(textsOf(fitTexts(steps))).size).toBe(6);
    expect(textsOf(fitTexts(steps)).slice(5)).toEqual(
      Array.from({ length: 3 }, () => expect.stringMatching(CLOSE_MESSAGE)),
    );
  });

  it("answers under a reply, then goes on with what wasn't said", () => {
    const side = [newMessage(now), newMessage(now), newMessage(now)];
    const [message] = fitTexts([{ ...newMessage(now), side }]);

    expectFitted(sideOf(message), [ANSWERED, IDEA_MESSAGE, CLOSE_MESSAGE]);
  });

  it("opens again under an invitation that nobody accepted", () => {
    const [connect] = fitTexts([
      newConnect(now, { side: [newEmail(now), newFollowUp(now), newFollowUp(now)] }),
    ]);

    expectFitted(sideOf(connect), [FIRST_EMAIL, IDEA_EMAIL, CLOSE_EMAIL]);
  });

  it("gives every comment on a path other words, and starts over after the sixth", () => {
    const comments = Array.from({ length: 7 }, () => newPlainStep("comment", now));
    const texts = textsOf(fitTexts(comments));

    expect(new Set(texts).size).toBe(6);
    expect(texts[6]).toBe(texts[0]);
  });

  it("leaves what somebody wrote", () => {
    const own = { ...newMessage(now), text: "Hello {first_name}" };

    expect(textsOf(fitTexts([newMessage(now), own, newMessage(now)]))).toEqual([
      expect.stringMatching(FIRST_MESSAGE),
      "Hello {first_name}",
      expect.stringMatching(CLOSE_MESSAGE),
    ]);
    expectFitted(fitTexts([own, newMessage(now)]), [/Hello/, IDEA_MESSAGE]);
    expect(
      STORY.test(textsOf(fitTexts([own, own, newMessage(now), newMessage(now)]))[2] ?? ""),
    ).toBe(true);
  });

  it("uses only variables that can be filled in", () => {
    const steps = [
      newConnect(now),
      ...Array.from({ length: 6 }, () => newPlainStep("comment", now)),
      ...Array.from({ length: 6 }, () => newMessage(now)),
      newEmail(now),
      ...Array.from({ length: 6 }, () => newFollowUp(now)),
    ];

    for (const text of textsOf(fitTexts(steps))) {
      expect(templateProblem(text)).toBeNull();
    }
  });
});

describe("textRoleOf", () => {
  const rolesOf = (steps: readonly SequenceStep[]) => steps.map(({ id }) => textRoleOf(steps, id));

  it("names what each text on a path is there for", () => {
    const answers = [newMessage(now), newMessage(now)];
    const steps = [
      { ...newMessage(now), side: answers },
      newEmail(now),
      newFollowUp(now),
      newFollowUp(now),
    ];

    expect(rolesOf(steps)).toEqual(["first", "also", "idea", "close"]);
    expect(answers.map(({ id }) => textRoleOf(steps, id))).toEqual(["answered", "close"]);
  });

  it("opens for a step it doesn't know", () => {
    expect(textRoleOf([newMessage(now)], "gone")).toBe("first");
  });
});
