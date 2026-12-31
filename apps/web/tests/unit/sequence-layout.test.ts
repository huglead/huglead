import type { SequenceTemplate } from "@huglead/shared/dtos";
import { sequenceTemplates, templateSteps } from "@huglead/shared/sequence";
import { describe, expect, it } from "vitest";
import {
  CARD_WIDTH,
  layoutSequence,
  PILL_HEIGHT,
  type SequenceLayout,
  wirePath,
} from "../../src/lib/sequence-layout";

const LETTER_WIDTH = 8;
const PILL_ROOM = 66;

interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

function measureText(text: string): number {
  return text.length * LETTER_WIDTH;
}

function layoutOf(template: SequenceTemplate): SequenceLayout {
  return layoutSequence(templateSteps(template), measureText);
}

function cardsOf({ steps }: SequenceLayout) {
  return steps.map(({ entry, height, x, y }) => ({ height, type: entry.step.type, x, y }));
}

function boxesOf({ pills, steps }: SequenceLayout): Box[] {
  return [
    ...steps.map(({ height, x, y }) => ({
      bottom: y + height,
      left: x - CARD_WIDTH / 2,
      right: x + CARD_WIDTH / 2,
      top: y,
    })),
    ...pills.map(({ text, x, y }) => {
      const width = measureText(text) + PILL_ROOM;
      return { bottom: y + PILL_HEIGHT, left: x - width / 2, right: x + width / 2, top: y };
    }),
  ];
}

function touches(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

describe("layoutSequence", () => {
  it("leaves only the first card and the end of its line when there are no steps", () => {
    expect(layoutOf("blank")).toEqual({
      height: 100,
      left: -124,
      pills: [],
      right: 124,
      steps: [],
      wires: [
        {
          bottom: 70,
          fork: null,
          id: "root/0",
          index: 0,
          isEnd: true,
          line: "root",
          top: 46,
          x: 0,
        },
      ],
    });
  });

  it("puts steps without an answer straight below each other", () => {
    expect(cardsOf(layoutOf("slow")).slice(0, 3)).toEqual([
      { height: 74, type: "visit", x: 0, y: 98 },
      { height: 74, type: "follow", x: 0, y: 224 },
      { height: 74, type: "like", x: 0, y: 350 },
    ]);
  });

  it("forks below an invitation: accepted at the left, not accepted at the right", () => {
    const layout = layoutOf("warm");
    const { pills } = layout;
    const accepted = pills.find(({ text }) => text === "Accepted");
    const notAccepted = pills.find(({ text }) => text.startsWith("Not accepted"));
    const withdraw = cardsOf(layout).find(({ type }) => type === "withdraw");

    expect(accepted?.x).toBeLessThan(0);
    expect(notAccepted?.x).toBeGreaterThan(0);
    expect(accepted?.y).toBe(notAccepted?.y);
    expect(withdraw).toMatchObject({ height: 46, x: notAccepted?.x });
  });

  it("goes straight on without a reply, and hangs a reply at the left", () => {
    const layout = layoutOf("emails");
    const replies = layout.pills.filter(({ path }) => path === "yes");

    expect(cardsOf(layout).map(({ x }) => x)).toEqual([0, 0, 0]);
    expect(replies.map(({ text, x }) => [text, x < 0])).toEqual([
      ["Replied", true],
      ["Replied", true],
      ["Replied", true],
    ]);
  });

  it.each(sequenceTemplates)("lets nothing touch in $name", ({ id }) => {
    const layout = layoutOf(id);
    const boxes = boxesOf(layout);

    expect(
      boxes.flatMap((box, index) => boxes.slice(index + 1).filter((other) => touches(box, other))),
    ).toEqual([]);
    expect(Math.min(...boxes.map(({ left }) => left), layout.left)).toBe(layout.left);
    expect(Math.max(...boxes.map(({ right }) => right), layout.right)).toBe(layout.right);
    expect(Math.max(...boxes.map(({ bottom }) => bottom), layout.height)).toBe(layout.height);
  });
});

describe("wirePath", () => {
  const WIRE = {
    bottom: 100,
    fork: null,
    id: "root/0",
    index: 0,
    isEnd: false,
    line: "root",
    top: 48,
    x: 0,
  };

  it("goes straight down between two cards, and from the card where the main path goes on", () => {
    expect(wirePath(WIRE)).toBe("M0 48L0 100");
    expect(wirePath({ ...WIRE, fork: { x: 0, y: 0 } })).toBe("M0 0L0 100");
  });

  it("turns with round corners to both sides", () => {
    expect(wirePath({ ...WIRE, fork: { x: 0, y: 0 }, x: 40 })).toBe(
      "M0 0L0 2Q0 12 10 12L30 12Q40 12 40 22L40 100",
    );
    expect(wirePath({ ...WIRE, fork: { x: 0, y: 0 }, x: -40 })).toBe(
      "M0 0L0 2Q0 12 -10 12L-30 12Q-40 12 -40 22L-40 100",
    );
  });

  it("makes the corners smaller when the lines are close", () => {
    expect(wirePath({ ...WIRE, fork: { x: 0, y: 0 }, x: 8 })).toBe(
      "M0 0L0 8Q0 12 4 12L4 12Q8 12 8 16L8 100",
    );
  });
});
