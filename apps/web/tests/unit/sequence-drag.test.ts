import type { SequenceStep, SequenceStepType, SequenceTemplate } from "@huglead/shared/dtos";
import {
  entryOf,
  NOTHING_LOCKED,
  ROOT_LINE,
  sequenceTemplates,
  templateSteps,
  walkSequence,
  type SequenceEntry,
} from "@huglead/shared/sequence";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  edgeSpeed,
  hasMoved,
  holdStep,
  movedTo,
  nearestSpot,
  nextSpot,
  placeText,
  type DropSpot,
  type HeldStep,
} from "../../src/lib/sequence-drag";
import { layoutSequence } from "../../src/lib/sequence-layout";

function measureText(text: string): number {
  return text.length * 8;
}

function firstOf(steps: readonly SequenceStep[], type: SequenceStepType): SequenceEntry {
  const entry = walkSequence(steps).find(({ step }) => step.type === type);

  if (entry === undefined) {
    throw new Error(`There is no ${type}`);
  }

  return entry;
}

function heldOf(template: SequenceTemplate, type: SequenceStepType): HeldStep {
  const steps = templateSteps(template);
  const held = holdStep(steps, firstOf(steps, type), NOTHING_LOCKED, measureText);

  if (held === null) {
    throw new Error(`The ${type} can't be held`);
  }

  return held;
}

function spotAt({ spots }: HeldStep, wanted: (spot: DropSpot) => boolean): DropSpot {
  const spot = spots.find(wanted);

  if (spot === undefined) {
    throw new Error("There is no such spot");
  }

  return spot;
}

function typesOf(steps: readonly SequenceStep[]): SequenceStepType[] {
  return walkSequence(steps).map(({ step }) => step.type);
}

describe("holding a step", () => {
  it("starts where the step is, with every other place ready", () => {
    const steps = templateSteps("warm");
    const entry = firstOf(steps, "like");
    const held = holdStep(steps, entry, NOTHING_LOCKED, measureText);
    const placed = layoutSequence(steps, measureText).steps.find(
      ({ entry: { step } }) => step.id === entry.step.id,
    );

    expect(held).toMatchObject({
      from: { index: 1, line: ROOT_LINE },
      id: entry.step.id,
      name: "Like a post",
      order: walkSequence(steps).map(({ step }) => step.id),
      reason: null,
      spot: { steps, x: placed?.x, y: (placed?.y ?? 0) + (placed?.height ?? 0) / 2 },
    });
    expect(held === null ? null : hasMoved(held)).toBe(false);
    expect(held?.spots.length).toBeGreaterThan(5);
  });

  it("keeps the others behind a step that leads came to", () => {
    const steps = templateSteps("warm");
    const locked = new Set([firstOf(steps, "visit").step.id, firstOf(steps, "like").step.id]);
    const held = holdStep(steps, firstOf(steps, "email"), locked, measureText);
    const passed = held?.spots
      .filter(({ reason }) => reason === "Leads already came through here")
      .map(({ index, line }) => `${line}/${String(index)}`);

    expect(passed).toEqual([`${ROOT_LINE}/0`, `${ROOT_LINE}/1`]);
  });

  it("isn't possible once the step and its path are gone", () => {
    const entry = firstOf(templateSteps("warm"), "message");

    expect(
      holdStep(templateSteps("direct"), { ...entry, line: "gone" }, NOTHING_LOCKED, measureText),
    ).toBeNull();
  });
});

describe("moving a held step", () => {
  it("shows the steps as they would be, and nothing new over the same place", () => {
    const held = heldOf("warm", "like");
    const first = spotAt(held, ({ index, line }) => index === 0 && line === ROOT_LINE);
    const moved = movedTo(held, first);

    expect(typesOf(moved.spot.steps).slice(0, 3)).toEqual(["like", "visit", "connect"]);
    expect(hasMoved(moved)).toBe(true);
    expect(movedTo(moved, first)).toBe(moved);
  });

  it("keeps the last good place over a refused one, and says why", () => {
    const held = heldOf("warm", "message");
    const refused = spotAt(held, ({ reason }) => reason !== null);
    const over = movedTo(held, refused);

    expect(over).toEqual({ ...held, reason: refused.reason });
    expect(movedTo(over, refused)).toBe(over);
    expect(movedTo(over, held.spot)).toEqual(held);
  });

  it("is said in words", () => {
    const held = heldOf("warm", "like");

    expect(placeText(held)).toBe("Like a post, place 2 of 5.");
    expect(
      placeText(
        movedTo(
          held,
          spotAt(held, ({ index, line }) => index === 0 && line === ROOT_LINE),
        ),
      ),
    ).toBe("Like a post, place 1 of 5.");
  });
});

describe("the nearest place", () => {
  const held = heldOf("both", "email");

  it("is the one under the card", () => {
    held.spots.forEach((spot) => {
      expect(nearestSpot(held, spot)).toMatchObject({ index: spot.index, line: spot.line });
    });
  });

  it("is on the step's own path when two are equally far away", () => {
    const { spot } = held;
    const [own, other] = [
      { ...spot, x: 0, y: 0 },
      { ...spot, line: "other", x: 100, y: 0 },
    ];
    const between = { ...held, spot: other, spots: [other, own] };

    expect(nearestSpot(between, { x: 50, y: 0 })).toBe(own);
    expect(nearestSpot(between, { x: 95, y: 0 })).toBe(other);
  });
});

describe("the arrow keys", () => {
  it("go from one allowed place to the next, and stop at both ends", () => {
    const held = heldOf("warm", "message");
    const free = held.spots.filter(({ reason }) => reason === null);
    const down = nextSpot(
      movedTo(
        held,
        spotAt(held, (spot) => spot === free[0]),
      ),
      1,
    );

    expect(free.length).toBeGreaterThan(1);
    expect(down).toBe(free[1]);
    expect(
      nextSpot(
        movedTo(
          held,
          spotAt(held, (spot) => spot === free[0]),
        ),
        -1,
      ),
    ).toBeNull();
    expect(
      nextSpot(
        movedTo(
          held,
          spotAt(held, (spot) => spot === free.at(-1)),
        ),
        1,
      ),
    ).toBeNull();
  });
});

describe("near an edge", () => {
  it.each([
    [500, 0],
    [48, 0],
    [952, 0],
    [40, -2],
    [960, 2],
    [-200, -12],
    [1300, 12],
  ])("at %i of 1000 the canvas scrolls by %i", (at, speed) => {
    expect(edgeSpeed(at, 0, 1000)).toBe(speed);
  });
});

describe("any step of any ready-made sequence", () => {
  const anyHeld = fc
    .constantFrom(...sequenceTemplates.map(({ id }) => id))
    .map((template) => templateSteps(template))
    .filter((steps) => steps.length > 0)
    .chain((steps) =>
      fc.record({
        entry: fc.constantFrom(...walkSequence(steps)),
        points: fc.array(
          fc.record({
            x: fc.integer({ max: 900, min: -900 }),
            y: fc.integer({ max: 1500, min: 0 }),
          }),
          { minLength: 1 },
        ),
        steps: fc.constant(steps),
      }),
    );

  it("can be dropped anywhere without losing a step or breaking a rule", () => {
    fc.assert(
      fc.property(anyHeld, ({ entry, points, steps }) => {
        const start = holdStep(steps, entry, NOTHING_LOCKED, measureText);
        const dropped = points.reduce<HeldStep | null>(
          (held, point) => (held === null ? null : movedTo(held, nearestSpot(held, point))),
          start,
        );

        expect(dropped?.spot.reason).toBeNull();
        expect(
          walkSequence(dropped?.spot.steps ?? [])
            .map(({ step }) => step.id)
            .toSorted(),
        ).toEqual(
          walkSequence(steps)
            .map(({ step }) => step.id)
            .toSorted(),
        );
        expect(entryOf(dropped?.spot.steps ?? [], entry.step.id)).toMatchObject({
          index: dropped?.spot.index,
          line: dropped?.spot.line,
        });
      }),
    );
  });
});
