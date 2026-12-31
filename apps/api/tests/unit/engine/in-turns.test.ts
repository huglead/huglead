import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { inTurns } from "../../../src/engine/in-turns.js";

const namedLists = fc
  .array(fc.nat(6), { maxLength: 6 })
  .map((lengths) =>
    lengths.map((length, list) => Array.from({ length }, (_, turn) => ({ list, turn }))),
  );

describe("inTurns", () => {
  it("takes one item of each list, then the next, and goes on past the lists that ran out", () => {
    expect(inTurns([["a1", "a2", "a3"], [], ["b1"], ["c1", "c2"]])).toEqual([
      ...["a1", "b1", "c1"],
      ...["a2", "c2"],
      "a3",
    ]);
    expect(inTurns([])).toEqual([]);
  });

  it("keeps every item once, by turn and then by list", () => {
    fc.assert(
      fc.property(namedLists, (lists) => {
        const byTurn = lists
          .flat()
          .toSorted((one, other) => one.turn - other.turn || one.list - other.list);

        expect(inTurns(lists)).toEqual(byTurn);
      }),
    );
  });
});
