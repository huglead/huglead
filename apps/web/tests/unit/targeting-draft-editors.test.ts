import { industries } from "@huglead/shared/constants";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  draftedTargeting,
  EMPTY_TARGETING_DRAFT,
  storedTargeting,
  targetingChanges,
  withChanges,
  withoutSaved,
  withoutUnchanged,
  type Targeting,
  type TargetingDraft,
} from "../../src/lib/targeting-draft";
import { productFixture } from "../support/product-fixture";
import { watchTwoEditors } from "../support/two-editors";

type Step =
  | { by: "me" | "them"; kind: "add" }
  | { by: "me" | "them"; index: number; kind: "remove" }
  | { kind: "clear" | "continue" | "proceed" | "refresh" };

type Editors = ReturnType<typeof watchTwoEditors>;

interface EditedList {
  // Empty means "All".
  hasAll: boolean;
  read: (targeting: Targeting) => string[];
  start: string[];
  // What each side can add, by turns.
  toAdd: string[];
  toChanges: (list: string[]) => Partial<Targeting>;
}

const EXCLUSIONS: EditedList = {
  hasAll: false,
  read: ({ exclusions }) => exclusions,
  start: ["s1", "s2", "s3"],
  toAdd: Array.from({ length: 30 }, (_item, index) => `entry ${String(index)}`),
  toChanges: (exclusions) => ({ exclusions }),
};
const INDUSTRIES: EditedList = {
  hasAll: true,
  read: ({ targetIndustries }) => targetIndustries,
  start: industries.slice(0, 1),
  toAdd: industries.slice(1, -1),
  toChanges: (list) => ({ targetIndustries: industries.filter((name) => list.includes(name)) }),
};
const FIELDS = ["exclusions", "targetIndustries"] as const;

const by = fc.constantFrom<"me" | "them">("me", "them");
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ by, kind: fc.constant("add" as const) }),
  fc.record({ by, index: fc.nat({ max: 9 }), kind: fc.constant("remove" as const) }),
  fc.record({
    kind: fc.constantFrom(
      "clear" as const,
      "continue" as const,
      "proceed" as const,
      "refresh" as const,
    ),
  }),
);

// The state `useTargetingDraft` keeps, with the api behind it that other editors use too. A save
// proceeds in two steps: it reads the product and sends the change, and then it is answered.
function openStep({ read, start, toChanges }: EditedList, editors: Editors) {
  let product = productFixture({ ...toChanges(start), status: "ready" });
  let api = product;
  let draft: TargetingDraft = EMPTY_TARGETING_DRAFT;
  let saving: { isSent: boolean; wanted: TargetingDraft } | null = null;
  let answer = product;

  const shown = () => read(draftedTargeting(storedTargeting(product), draft));
  const stored = () => read(storedTargeting(api));
  const render = () => {
    draft = saving === null ? withoutUnchanged(draft, storedTargeting(product)) : draft;
  };

  const step = {
    change: (list: string[]) => {
      draft = withChanges(draft, toChanges(list), storedTargeting(product));
      render();
    },
    editElsewhere: (list: string[]) => {
      api = { ...api, ...toChanges(list) };
    },
    proceed: () => {
      if (saving === null) {
        return;
      }

      const { isSent, wanted } = saving;

      if (isSent) {
        product = answer;
        draft = withoutSaved(draft, wanted, FIELDS, storedTargeting(answer));
        saving = null;
        render();
        editors.hear(shown(), read(storedTargeting(answer)));
      } else {
        const changes = targetingChanges(api, wanted, FIELDS);
        product = api;

        if (changes !== null) {
          const mine = read({ ...storedTargeting(api), ...wanted.values });
          editors.save({
            mine,
            stored: stored(),
            value: read({ ...storedTargeting(api), ...changes }),
          });
          api = { ...api, ...changes };
        }

        answer = api;
        saving = { isSent: true, wanted };
      }
    },
    // A poll that lands between a save and its answer is newer than that answer, which the page
    // then falls back to until the next poll.
    refresh: () => {
      if (saving === null) {
        product = api;
        render();
      }
    },
    save: () => {
      if (saving === null && targetingChanges(product, draft, FIELDS) !== null) {
        saving = { isSent: false, wanted: draft };
      }
    },
    shown,
    stored,
  };

  return step;
}

describe("a person in onboarding and an agent who change the same list in any order", () => {
  it.each([
    ["exclusions", EXCLUSIONS],
    ['industries, where none means "All"', INDUSTRIES],
  ])("lose nothing of each other in %s", (_name, list) => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 30, size: "max" }), (steps) => {
        const editors = watchTwoEditors(list.start, list.hasAll);
        const page = openStep(list, editors);
        const toAdd = [...list.toAdd];

        for (const taken of steps) {
          if (taken.kind === "add") {
            const entry = toAdd.shift();

            if (entry !== undefined) {
              editors.add(taken.by, entry);

              if (taken.by === "me") {
                page.change([...page.shown(), entry]);
              } else {
                page.editElsewhere([...page.stored(), entry]);
              }
            }
          } else if (taken.kind === "remove") {
            const entry = (taken.by === "me" ? page.shown() : page.stored())[taken.index];
            const without = (all: string[]) => all.filter((other) => other !== entry);

            if (entry !== undefined) {
              editors.remove([entry]);

              if (taken.by === "me") {
                page.change(without(page.shown()));
              } else {
                page.editElsewhere(without(page.stored()));
              }
            }
          } else if (taken.kind === "clear") {
            editors.remove(page.shown());
            page.change([]);
          } else if (taken.kind === "continue") {
            page.save();
          } else if (taken.kind === "proceed") {
            page.proceed();
          } else {
            page.refresh();
          }

          editors.see(page.shown(), page.stored());
        }

        page.proceed();
        page.proceed();
        page.save();
        page.proceed();
        page.proceed();
        page.refresh();

        expect(editors.wrong).toEqual([]);
        expect(page.stored().toSorted()).toEqual(editors.left(page.stored()));
        expect(page.shown()).toEqual(page.stored());
      }),
      { numRuns: 1000 },
    );
  });
});
