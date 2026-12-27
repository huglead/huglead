import { companySizes, companyTypes, industries } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Edit, Merge } from "../../src/lib/autosave";
import { textListMerge, type TextListRules } from "../../src/lib/list-merge";
import { productListMerges } from "../../src/lib/product-lists";

const LETTERS = ["a", "b", "c", "d", "e", "f"];
const NONE: TextListRules = { itemsName: "keywords", maxItems: 100 };
const ALL: TextListRules = { ...NONE, options: LETTERS };
const KEPT: TextListRules = { ...NONE, isKeptFilled: true };

const RUNS = { numRuns: 3000 };
const SPELLINGS = [(text: string) => text, (text: string) => text.toUpperCase()];

function keyOf(text: string): string {
  return text.toLowerCase();
}

function keysOf(list: readonly string[]): string[] {
  return list.map(keyOf);
}

function without(left: readonly string[], right: readonly string[]): string[] {
  const others = new Set(keysOf(right));
  return left.filter((text) => !others.has(keyOf(text)));
}

function shared(left: readonly string[], right: readonly string[]): string[] {
  return without(left, without(left, right));
}

function isSame(left: readonly string[], right: readonly string[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const entry = fc
  .tuple(fc.constantFrom(...LETTERS), fc.constantFrom(...SPELLINGS))
  .map(([text, spell]) => spell(text));
const list = fc.uniqueArray(entry, { maxLength: LETTERS.length, selector: keyOf });
const edit = fc.record({ before: list, mine: list, storedBefore: list, theirs: list });
const changedByBoth = edit.filter(
  ({ before, mine, theirs }) => !isSame(before, mine) && !isSame(before, theirs),
);

function edited(before: string[], mine: string[], theirs: string[]): Edit<string[]> {
  return { before, mine, storedBefore: before, theirs };
}

function merged(rules: TextListRules, lists: Edit<string[]>): string[] {
  const result = textListMerge(rules)(lists);

  if (!result.ok) {
    throw new Error(result.error);
  }

  return result.value;
}

// Rule 2: theirs, without what I removed, plus what I added.
function entriesOf({ before, mine, theirs }: Edit<string[]>): Set<string> {
  const removed = without(before, mine);
  return new Set(keysOf([...without(theirs, removed), ...without(mine, before)]));
}

describe("the merge of a list that two editors changed", () => {
  it("rule 1: takes the other list as it is when one side changed nothing", () => {
    fc.assert(
      fc.property(fc.constantFrom(NONE, ALL, KEPT), list, list, (rules, before, changed) => {
        expect(merged(rules, edited(before, before, changed))).toEqual(changed);
        expect(merged(rules, edited(before, changed, before))).toEqual(changed);
      }),
      RUNS,
    );
  });

  it("rule 2: has every entry that is left or was added, once, and none that was removed", () => {
    fc.assert(
      fc.property(changedByBoth, (lists) => {
        const { before, mine, theirs } = lists;
        const keys = keysOf(merged(NONE, lists));

        expect(new Set(keys)).toEqual(entriesOf(lists));
        expect(new Set(keys).size).toBe(keys.length);
        expect(shared(keys, without(before, mine)), "I removed it").toEqual([]);
        expect(shared(keys, without(shared(before, mine), theirs)), "they removed it").toEqual([]);
      }),
      RUNS,
    );
  });

  it("rule 2: keeps the stored order, or mine where I changed it, and adds at the end", () => {
    fc.assert(
      fc.property(changedByBoth, (lists) => {
        const { before, mine, theirs } = lists;
        const result = keysOf(merged(NONE, lists));
        const isReordered = !isSame(keysOf(shared(before, mine)), keysOf(shared(mine, before)));
        const [first, second] = isReordered ? [mine, theirs] : [theirs, mine];
        const leading = keysOf(shared(first, result));

        expect(result).toEqual([...leading, ...without(keysOf(shared(second, result)), leading)]);
      }),
      RUNS,
    );
  });

  it("rule 2: keeps my spelling where I changed it, and the stored one everywhere else", () => {
    fc.assert(
      fc.property(changedByBoth, (lists) => {
        const { before, mine, theirs } = lists;

        for (const text of merged(NONE, lists)) {
          const [stored] = shared(theirs, [text]);
          const isRespelled = shared(before, [text]).length > 0 && !before.includes(text);
          expect(text === stored || (mine.includes(text) && (isRespelled || !stored))).toBe(true);
        }
      }),
      RUNS,
    );
  });

  it('rule 3: takes "All" for a choice, and never makes it out of two filled lists', () => {
    fc.assert(
      fc.property(changedByBoth, (lists) => {
        const { before, mine, storedBefore, theirs } = lists;
        const result = merged(ALL, lists);
        const added = [...without(mine, before), ...without(theirs, before)];
        const isMineNarrow = mine.length > 0 && mine.length < LETTERS.length;

        if (mine.length > 0 && theirs.length > 0) {
          expect(result).not.toEqual([]);
        }

        if (before.length === 0 && storedBefore.length === 0) {
          expect(result, "both chose something else than All").toEqual(mine);
        } else if (mine.length === 0 && theirs.length === LETTERS.length) {
          expect(result, "both chose All").toEqual([]);
        } else if (isMineNarrow && theirs.length === 0 && before.length === LETTERS.length) {
          expect(result, "only I left All, which was every option by name").toEqual(mine);
        } else if (mine.length === 0 || theirs.length === 0) {
          expect(new Set(keysOf(result)), "All, unless something was added").toEqual(
            new Set(keysOf(added)),
          );
        } else if (entriesOf(lists).size === 0) {
          expect(result, "each removed what the other kept").toEqual(mine);
        } else {
          expect(new Set(keysOf(result))).toEqual(entriesOf(lists));
        }
      }),
      RUNS,
    );
  });

  it("changes nothing when it is done again", () => {
    fc.assert(
      fc.property(fc.constantFrom(NONE, ALL, KEPT), edit, (rules, lists) => {
        const once = merged(rules, lists);
        expect(merged(rules, edited(lists.mine, lists.mine, once))).toEqual(once);
        expect(merged(rules, edited(once, once, once))).toEqual(once);
      }),
      RUNS,
    );
  });
});

describe('"All" and filled lists', () => {
  const before = ["Design", "Legal"];

  it.each([
    [
      "I removed the last entry and an agent added one",
      ["Design"],
      [],
      ["Design", "Legal"],
      ["Legal"],
    ],
    [
      "an agent chose All and I added one",
      before,
      ["Design", "Legal", "Education"],
      [],
      ["Education"],
    ],
    ["I chose All and an agent only removed one", before, [], ["Design"], []],
    ["an agent chose All and I only removed one", before, ["Design"], [], []],
    ["each removed what the other kept", before, ["Design"], ["Legal"], ["Design"]],
    ["both left All", [], ["Design"], ["Legal"], ["Design"]],
  ])("%s", (_case, started, mine, theirs, expected) => {
    expect(merged(ALL, edited(started, mine, theirs))).toEqual(expected);
  });

  it("keeps theirs next to my choice when only my screen said All", () => {
    const lists = { before: [], mine: ["Design"], storedBefore: ["Legal"] };

    expect(merged(ALL, { ...lists, theirs: ["Legal"] })).toEqual(["Legal", "Design"]);
    expect(merged(ALL, { ...lists, theirs: ["Education"] })).toEqual(["Education", "Design"]);
  });

  it("every option chosen is All too", () => {
    const expectAll = <Choice extends string>(
      options: readonly Choice[],
      merge: Merge<Choice[]>,
    ) => {
      const theirs = [...options];
      const others = theirs.slice(0, -1);
      const send = (mine: Choice[]) =>
        merge({ before: others, mine, storedBefore: others, theirs });

      expect(send([]), "I chose the last one too").toEqual({ ok: true, value: [] });
      expect(send(others.slice(1)), "I removed one").toEqual({ ok: true, value: theirs.slice(1) });
      expect(
        merge({ before: theirs, mine: others, storedBefore: theirs, theirs: [] }),
        "I narrowed All, which they only wrote differently",
      ).toEqual({ ok: true, value: others });
    };

    expectAll(companySizes, productListMerges.targetCompanySizes);
    expectAll(companyTypes, productListMerges.targetCompanyTypes);
    expectAll(industries, productListMerges.targetIndustries);
  });

  it("never empties the job titles or key features by a merge, for the engine then picks its own", () => {
    for (const field of ["targetTitles", "keyFeatures"] as const) {
      const lists = edited(["Owner", "Chef"], ["Owner"], ["Chef"]);

      expect(productListMerges[field](lists)).toEqual({ ok: true, value: ["Owner"] });
      expect(productListMerges.keywords(lists)).toEqual({ ok: true, value: [] });
    }
  });

  it("keeps the job titles of both that started from none", () => {
    expect(productListMerges.targetTitles(edited([], ["Owner"], ["Chef"]))).toEqual({
      ok: true,
      value: ["Chef", "Owner"],
    });
  });
});

describe("entries that are the same", () => {
  it("compares as the field does, by case and spaces, and keeps the stored spelling", () => {
    expect(
      merged(NONE, edited(["logo"], ["logo", "Cafe sign", "menu"], ["logo", "cafe  sign"])),
    ).toEqual(["logo", "cafe  sign", "menu"]);
  });

  it("keeps a text that is in the list twice", () => {
    expect(merged(NONE, edited(["Fast", "Fast"], ["Fast", "Fast", "Cheap"], ["Fast"]))).toEqual([
      "Fast",
      "Cheap",
    ]);
    expect(merged(NONE, edited(["Fast", "Fast"], ["Fast"], ["Fast", "Fast", "New"]))).toEqual([
      "Fast",
      "New",
    ]);
  });
});

describe("a merged list over its limit", () => {
  const eight = Array.from({ length: 8 }, (_item, index) => `keyword ${String(index)}`);

  it("is refused with what to do, and accepted once that is done", () => {
    const theirs = [...eight, "agent 1", "agent 2"];
    const mine = [...eight, "mine 1", "mine 2"];

    expect(productListMerges.keywords(edited(eight, mine, theirs))).toEqual({
      error: "Someone else added keywords, and only 10 fit. Remove 2 to save.",
      ok: false,
    });
    expect(productListMerges.keywords(edited(eight, mine.slice(2), theirs))).toEqual({
      ok: true,
      value: [...theirs.slice(2), "mine 1", "mine 2"],
    });
  });
});
