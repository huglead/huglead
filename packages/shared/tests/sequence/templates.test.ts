import type { SequenceStep, SequenceTemplate } from "@huglead/storage-values";
import { describe, expect, it } from "vitest";
import {
  isSplitStep,
  recommendedTemplate,
  sequenceStepDefinitions,
  SequenceStepsSchema,
  sequenceTemplates,
  templateSteps,
  waitText,
  walkSequence,
} from "../../src/sequence/index.js";

function outline(steps: readonly SequenceStep[]): string[] {
  return steps.flatMap((step) => {
    const within = isSplitStep(step) ? `, ${String(step.within)} days for an answer` : "";
    const note = step.type === "connect" && step.note ? ", with a note" : "";
    const side = isSplitStep(step) ? outline(step.side).map((line) => `> ${line}`) : [];

    return [
      `${waitText(step.wait)}: ${sequenceStepDefinitions[step.type].name}${note}${within}`,
      ...side,
    ];
  });
}

function textsOnPaths(steps: readonly SequenceStep[], above: readonly string[] = []): string[][] {
  const texts = [...above];
  const sides = steps.flatMap((step) => {
    if ("text" in step && step.type !== "connect") {
      texts.push(step.text);
    }

    return isSplitStep(step) ? textsOnPaths(step.side, [...texts]) : [];
  });

  return [texts, ...sides];
}

describe("the ready-made sequences", () => {
  it("are eight, and one of them is recommended", () => {
    expect(sequenceTemplates.map(({ name }) => name)).toEqual([
      "Warm intro",
      "Straight to connect",
      "Join the conversation",
      "Three emails",
      "Email, then LinkedIn",
      "Two ways in",
      "Slow and steady",
      "Blank",
    ]);
    expect(recommendedTemplate).toBe("warm");
  });

  it.each<[SequenceTemplate, string[]]>([
    [
      "warm",
      [
        "Right away: Visit profile",
        "1 day: Like a post",
        "1–2 days: Connect, 7 days for an answer",
        "> Right away: Withdraw invitation",
        "1 day: Message, 3 days for an answer",
        "Right away: Email, 3 days for an answer",
      ],
    ],
    [
      "direct",
      [
        "Right away: Connect, 7 days for an answer",
        "3 hours: Message, 4 days for an answer",
        "Right away: Message, 3 days for an answer",
      ],
    ],
    [
      "talk",
      [
        "Right away: Follow",
        "2–5 hours: Comment",
        "1–2 days: Connect, with a note, 7 days for an answer",
        "> Right away: Like a post",
        "> 7 days: Withdraw invitation",
        "1 day: Message, 3 days for an answer",
        "Right away: Message, 3 days for an answer",
      ],
    ],
    [
      "emails",
      [
        "Right away: Email, 3 days for an answer",
        "Right away: Follow-up, 5 days for an answer",
        "Right away: Follow-up, 5 days for an answer",
      ],
    ],
    [
      "email_first",
      [
        "Right away: Email, 3 days for an answer",
        "Right away: Follow-up, 4 days for an answer",
        "Right away: Visit profile",
        "1–2 days: Connect, 7 days for an answer",
        "> Right away: Withdraw invitation",
        "1 day: Message, 3 days for an answer",
      ],
    ],
    [
      "both",
      [
        "Right away: Connect, with a note, 5 days for an answer",
        "> Right away: Email, 3 days for an answer",
        "> Right away: Follow-up, 4 days for an answer",
        "1 day: Message, 3 days for an answer",
        "Right away: Message, 4 days for an answer",
      ],
    ],
    [
      "slow",
      [
        "Right away: Visit profile",
        "2–3 days: Follow",
        "2–4 days: Like a post",
        "2–4 days: Comment",
        "3–5 days: Connect, 14 days for an answer",
        "1 day: Message, 5 days for an answer",
        "Right away: Email, 5 days for an answer",
        "Right away: Follow-up, 5 days for an answer",
      ],
    ],
    ["blank", []],
  ])("has the steps of %s", (template, lines) => {
    expect(outline(templateSteps(template))).toEqual(lines);
  });

  it.each(sequenceTemplates)("$name can be saved as it is", ({ id }) => {
    const steps = templateSteps(id);

    expect(SequenceStepsSchema.parse(steps)).toEqual(steps);
  });

  it.each(sequenceTemplates)("$name says nothing twice on a path", ({ id }) => {
    for (const texts of textsOnPaths(templateSteps(id))) {
      expect(new Set(texts).size).toBe(texts.length);
    }
  });

  it("names every step anew each time", () => {
    const ids = [...templateSteps("slow"), ...templateSteps("slow")].map(({ id }) => id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(walkSequence(templateSteps("both"))).toHaveLength(5);
  });
});
