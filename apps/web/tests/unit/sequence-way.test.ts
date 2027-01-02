import { ROOT_LINE, templateSteps, walkSequence } from "@huglead/shared/sequence";
import { describe, expect, it } from "vitest";
import { layoutSequence } from "../../src/lib/sequence-layout";
import { wayOf, wiresMovedOn } from "../../src/lib/sequence-way";
import { NOWHERE } from "../support/sequence-fixture";

const steps = templateSteps("warm");
const layout = layoutSequence(steps, (text) => text.length * 8);
const [visit = "", like = "", connect = "", ...behind] = walkSequence(steps).map(
  ({ step }) => step.id,
);

describe("wayOf", () => {
  it("is the line to every step they came to", () => {
    const way = wayOf(layout, { endLine: null, way: [visit, like, connect] });

    expect([...way.steps]).toEqual([visit, like, connect]);
    expect([...way.wires]).toEqual(["root/0", "root/1", "root/2"]);
  });

  it("goes to the end of the path they finished on, and past no step that is gone", () => {
    const way = wayOf(layout, { endLine: connect, way: [visit, "gone"] });
    const ends = layout.wires.filter(({ isEnd }) => isEnd);

    expect([...way.steps]).toEqual([visit]);
    expect([...way.wires]).toEqual(["root/0", ends.find(({ line }) => line === connect)?.id]);
  });
});

describe("the lines on the canvas", () => {
  it("lead from a path to the step or the end behind it", () => {
    const wires = new Set(layout.wires.map(({ id }) => id));

    expect(layout.pills.map(({ path, wireId }) => [path, wireId])).toContainEqual([
      "no",
      `${connect}/0`,
    ]);
    expect(layout.pills.every(({ wireId }) => wires.has(wireId))).toBe(true);
    expect(behind.length).toBeGreaterThan(0);
  });
});

describe("wiresMovedOn", () => {
  it("names the lines to where more people are than before", () => {
    const before = { ...NOWHERE, ends: { [ROOT_LINE]: 1 }, steps: { [like]: 2, [visit]: 3 } };
    const after = { ...NOWHERE, ends: { [ROOT_LINE]: 2 }, steps: { [like]: 3, [visit]: 1 } };

    expect(wiresMovedOn(layout, before, after).map(({ id, isEnd }) => [id, isEnd])).toEqual([
      ["root/1", false],
      [expect.stringMatching(/^root\/\d$/), true],
    ]);
    expect(wiresMovedOn(layout, after, after)).toEqual([]);
  });
});
