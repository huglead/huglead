// @vitest-environment happy-dom
import { httpStatus, time } from "@huglead/shared/constants";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import {
  autosaveWait,
  FieldSaver,
  fieldView,
  savableValue,
  type FieldSaverInput,
  type Merge,
} from "../../src/lib/autosave";
import { textListMerge } from "../../src/lib/list-merge";
import { inTurn } from "../../src/lib/turns";
import { watchTwoEditors } from "../support/two-editors";

type Outcome = "never arrived" | "ok" | "read failed" | "refused" | "stored but lost";

type Step =
  | { by: "me" | "them"; kind: "add" }
  | { by: "me" | "them"; index: number; kind: "remove" }
  | { kind: "clear" }
  | { kind: "enter" }
  | { kind: "leave" }
  | { kind: "refresh" }
  | { answerMs: number; kind: "next save"; outcome: Outcome; readMs: number }
  | { kind: "other field"; ms: number }
  | { kind: "wait"; ms: number };

type SharedStep = Exclude<Step, { kind: "add" | "clear" | "remove" }>;

type RewriteStep =
  | SharedStep
  | { by: "me" | "them"; kind: "write" }
  | { kind: "answer" }
  | { kind: "ask" }
  | { kind: "undo" };

type SuggestionStep =
  | SharedStep
  | { by: "me" | "them"; kind: "add" }
  | { kind: "clear" }
  | { index: number; kind: "they remove" }
  | { kind: "suggest" }
  | { kind: "they clear" }
  | { kind: "undo" };

interface StoredChange {
  stored: string[];
  value: string[];
}

interface Asked {
  // What there was to replace.
  over: string[];
  // What others stored since.
  since: string[];
}

interface EditedList {
  // Empty means "All".
  hasAll: boolean;
  // Without it the last write wins, as for a text.
  merge?: Merge<string[]>;
  start: string[];
}

const FAILURE = "Couldn't save it.";
const LONG = time.ONE_HOUR;
const REFUSED = new ApiError("Refused", httpStatus.CONFLICT);
const LOST = new TypeError("Failed to fetch");
const START = ["s1", "s2", "s3"];
const KEYWORDS: EditedList = {
  hasAll: false,
  merge: textListMerge({ itemsName: "keywords", maxItems: 100 }),
  start: START,
};
const TEXT: EditedList = { hasAll: false, start: ["s1"] };
// One entry to start with, so that "All" comes up often.
const INDUSTRIES: EditedList = {
  hasAll: true,
  merge: textListMerge({
    itemsName: "industries",
    maxItems: 100,
    options: Array.from({ length: 200 }, (_item, index) => `industry ${String(index)}`),
  }),
  start: ["s1"],
};

let scopes = 0;
let leavePage: () => void;

function wait(ms: number): Promise<unknown> {
  return vi.advanceTimersByTimeAsync(ms);
}

function sleep(ms: number): Promise<unknown> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// One field of a page, and the api behind it that other editors use too. A save reads the list
// first, and both take their time.
function openList(
  waitMs: number | null,
  { hasAll, merge, start }: EditedList = KEYWORDS,
  isHeld = false,
) {
  const editors = watchTwoEditors(start, hasAll);
  const saves: StoredChange[] = [];
  const api = {
    answerMs: 0,
    isReading: false,
    outcome: "ok" as Outcome,
    readMs: 0,
    stored: start,
  };
  // As the query cache: whatever a request read or saved last is what the page shows next.
  let cached = start;
  const render = () => field.update({ ...input, savedValue: cached });
  const showOnPage = (value: string[]) => {
    cached = value;
    setTimeout(render);
  };
  const input: FieldSaverInput<string[]> = {
    failureText: () => FAILURE,
    isHeld,
    merge,
    onFailedAfterLeaving: () => undefined,
    save: async (mine, toStore) => {
      const { answerMs, outcome, readMs } = api;
      api.outcome = "ok";
      api.isReading = true;
      await sleep(readMs);
      api.isReading = false;

      if (outcome === "read failed") {
        throw LOST;
      }

      const { stored } = api;
      const value = toStore === null ? mine : toStore(stored);
      showOnPage(stored);

      if (value === null) {
        return stored;
      }

      const isStored = outcome === "ok" || outcome === "stored but lost";
      editors.save({ mine, stored, value });
      saves.push({ stored, value });
      api.stored = isStored ? value : stored;
      await sleep(answerMs);

      if (outcome !== "ok") {
        throw outcome === "refused" ? REFUSED : LOST;
      }

      showOnPage(value);
      return value;
    },
    savedValue: start,
    scope: `list-${(scopes += 1)}`,
    waitMs,
  };
  const field = new FieldSaver(input);
  leavePage = field.open();

  return {
    api,
    editors,
    field,
    // A poll during the read of a save gets the same answer as that read.
    refresh: () => {
      if (!api.isReading) {
        cached = api.stored;
        render();
      }
    },
    saves,
    // Fields of one page are saved one after another.
    saveOtherField: (ms: number) => {
      void inTurn(input.scope, async () => {
        await sleep(ms);
      });
    },
    shown: () => field.store.getState().draft,
    view: () => fieldView(field.store.getState(), input),
  };
}

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  leavePage();
  vi.useRealTimers();
});

async function play(
  { api, field, refresh, saveOtherField }: ReturnType<typeof openList>,
  step: SharedStep,
): Promise<void> {
  if (step.kind === "enter") {
    void field.flush();
  } else if (step.kind === "leave") {
    field.leave();
  } else if (step.kind === "refresh") {
    refresh();
  } else if (step.kind === "next save") {
    api.answerMs = step.answerMs;
    api.outcome = step.outcome;
    api.readMs = step.readMs;
  } else if (step.kind === "other field") {
    saveOtherField(step.ms);
  } else {
    await wait(step.ms);
  }
}

const by = fc.constantFrom<"me" | "them">("me", "them");
const added = fc.record({ by, kind: fc.constant("add" as const) });
const clear = fc.constant({ kind: "clear" as const });
const sharedStep: fc.Arbitrary<SharedStep> = fc.oneof(
  {
    arbitrary: fc.constantFrom<SharedStep>(
      { kind: "enter" },
      { kind: "leave" },
      { kind: "refresh" },
    ),
    weight: 1,
  },
  fc.record({
    answerMs: fc.constantFrom(0, 700),
    kind: fc.constant("next save" as const),
    outcome: fc.constantFrom<Outcome>(
      "never arrived",
      "ok",
      "read failed",
      "refused",
      "stored but lost",
    ),
    readMs: fc.constantFrom(0, 300),
  }),
  fc.record({ kind: fc.constant("other field" as const), ms: fc.constantFrom(300, 5000) }),
  fc.record({ kind: fc.constant("wait" as const), ms: fc.constantFrom(0, 200, 500, 1000, 5000) }),
);
const step: fc.Arbitrary<Step> = fc.oneof(
  added,
  fc.record({ by, index: fc.nat({ max: 9 }), kind: fc.constant("remove" as const) }),
  clear,
  { arbitrary: sharedStep, weight: 6 },
);
const suggestionStep: fc.Arbitrary<SuggestionStep> = fc.oneof(
  added,
  fc.record({ index: fc.nat({ max: 3 }), kind: fc.constant("they remove" as const) }),
  { arbitrary: fc.constant<SuggestionStep>({ kind: "suggest" }), weight: 2 },
  fc.constantFrom<SuggestionStep>({ kind: "they clear" }, { kind: "undo" }),
  clear,
  { arbitrary: sharedStep, weight: 6 },
);
const rewriteStep: fc.Arbitrary<RewriteStep> = fc.oneof(
  fc.record({ by, kind: fc.constant("write" as const) }),
  { arbitrary: fc.constantFrom<RewriteStep>({ kind: "answer" }, { kind: "ask" }), weight: 3 },
  fc.constant<RewriteStep>({ kind: "undo" }),
  { arbitrary: sharedStep, weight: 6 },
);

describe("a person and another editor who change the same list in any order", () => {
  it.each([
    ["keywords", KEYWORDS],
    ['industries, where none means "All"', INDUSTRIES],
  ])("lose nothing of each other in %s, and typing is never replaced", async (_name, list) => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...Object.values(autosaveWait)),
        fc.array(step, { maxLength: 30, size: "max" }),
        async (waitMs, steps) => {
          const { api, editors, field, refresh, saveOtherField, shown, view } = openList(
            waitMs,
            list,
          );
          let typed: string[] | null = null;

          const changeMine = (value: string[]) => {
            field.change(value);
            typed = waitMs === autosaveWait.choice ? null : value;
          };

          for (const [index, taken] of steps.entries()) {
            if (taken.kind === "add") {
              const entry = `${taken.by} ${String(index)}`;
              editors.add(taken.by, entry);

              if (taken.by === "me") {
                changeMine([...shown(), entry]);
              } else {
                api.stored = [...api.stored, entry];
              }
            } else if (taken.kind === "remove") {
              // Nobody can tell a save that never arrived from one that somebody took back since.
              const others = api.stored.filter((entry) => !editors.isMine(entry));
              const entry = (taken.by === "me" ? shown() : others)[taken.index];

              if (entry !== undefined) {
                editors.remove([entry]);

                if (taken.by === "me") {
                  changeMine(shown().filter((other) => other !== entry));
                } else {
                  api.stored = api.stored.filter((other) => other !== entry);
                }
              }
            } else if (taken.kind === "clear") {
              editors.remove(shown());
              changeMine([]);
            } else if (taken.kind === "enter") {
              void field.flush();
            } else if (taken.kind === "leave") {
              field.leave();
              typed = null;
            } else if (taken.kind === "refresh") {
              refresh();
            } else if (taken.kind === "next save") {
              api.answerMs = taken.answerMs;
              api.outcome = taken.outcome;
              api.readMs = taken.readMs;
            } else if (taken.kind === "other field") {
              saveOtherField(taken.ms);
            } else {
              await wait(taken.ms);
            }

            editors.see(shown(), api.stored);

            if (typed !== null) {
              expect(shown()).toEqual(typed);
            }
          }

          field.leave();
          await wait(LONG);
          api.outcome = "ok";
          field.leave();
          await wait(LONG);

          expect(editors.wrong).toEqual([]);
          expect(api.stored.toSorted()).toEqual(editors.left(api.stored));

          api.stored = [...api.stored, "the last one"];
          refresh();
          await wait(LONG);
          expect(shown()).toEqual(api.stored);
          expect(view()).toMatchObject({ error: null, isUnsaved: false, status: "idle" });
          leavePage();
        },
      ),
      { numRuns: 1000 },
    );
  });
});

describe("a suggestion", () => {
  const SUGGESTED = "suggested";
  const NOTHING_CHOSEN: EditedList = { ...INDUSTRIES, start: [] };
  const isMine = (entry: string) => entry.startsWith("me ");

  it("only ever goes into an empty list, and Undo only takes it out, in any order", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(suggestionStep, { maxLength: 30, size: "max" }), async (steps) => {
        const page = openList(autosaveWait.choice, NOTHING_CHOSEN);
        const { api, field, refresh, saves, shown } = page;
        const phase = () => field.store.getState().suggestion;
        const removed = new Set<string>();

        for (const [index, taken] of steps.entries()) {
          if (taken.kind === "add") {
            const entry = `${taken.by} ${String(index)}`;

            if (taken.by === "me") {
              field.change([...shown(), entry]);
            } else {
              api.stored = [...api.stored, entry];
            }
          } else if (taken.kind === "they remove") {
            api.stored = api.stored.toSpliced(taken.index, 1);
          } else if (taken.kind === "they clear") {
            api.stored = [];
          } else if (taken.kind === "suggest") {
            // The page asks for one only while it shows none.
            if (phase() !== "taken") {
              field.suggest([SUGGESTED], []);
            }
          } else if (taken.kind === "undo") {
            // Nobody presses it before the page has settled.
            await wait(0);

            if (phase() === "taken" || phase() === "waiting") {
              field.fill([]);
            }
          } else if (taken.kind === "clear") {
            shown().forEach((entry) => removed.add(entry));
            field.change([]);
          } else {
            await play(page, taken);
          }
        }

        api.outcome = "ok";
        field.leave();
        await wait(LONG);
        field.leave();
        await wait(LONG);

        // What I add to a suggestion on my screen makes the whole list my choice.
        for (const { stored, value } of saves.filter((save) => !save.value.some(isMine))) {
          const kept = stored.filter((entry) => entry !== SUGGESTED && !removed.has(entry));

          if (value.includes(SUGGESTED) && !stored.includes(SUGGESTED)) {
            expect(stored).toEqual([]);
            expect(value).toEqual([SUGGESTED]);
          } else {
            expect(value).toEqual(expect.arrayContaining(kept));
            expect(stored).toEqual(expect.arrayContaining(value));
          }
        }

        api.stored = [...api.stored, "the last one"];
        refresh();
        expect(shown()).toEqual(api.stored);
        expect(page.view()).toMatchObject({ error: null, isUnsaved: false, status: "idle" });
        leavePage();
      }),
      { numRuns: 1000 },
    );
  });

  it("does not come along with what I add to it while others turn out to be first", async () => {
    const page = openList(autosaveWait.choice, NOTHING_CHOSEN);
    page.api.readMs = 300;
    page.field.suggest([SUGGESTED], []);
    await wait(0);
    expect(page.shown()).toEqual([SUGGESTED]);

    page.api.stored = ["theirs"];
    page.field.change([SUGGESTED, "mine"]);
    await wait(LONG);

    expect(page.api.stored).toEqual(["theirs", "mine"]);
    expect(page.shown()).toEqual(["theirs", "mine"]);
  });

  it("does not go in when theirs turn up while my own All is being saved", async () => {
    const page = openList(autosaveWait.choice, INDUSTRIES);
    page.api.readMs = 300;
    page.field.change([]);
    page.field.leave();
    page.field.suggest([SUGGESTED], []);
    page.api.stored = ["theirs"];
    await wait(LONG);

    expect(page.api.stored).toEqual(["theirs"]);
    expect(page.shown()).toEqual(["theirs"]);
    expect(page.field.store.getState().suggestion).toBe("declined");
  });

  it("does not go in once I left the page, while my own All was still being saved", async () => {
    const page = openList(autosaveWait.choice, INDUSTRIES);
    page.api.readMs = 300;
    page.field.change([]);
    page.field.leave();
    page.field.suggest([SUGGESTED], []);
    leavePage();
    await wait(LONG);

    expect(page.api.stored).toEqual([]);
  });

  it("is theirs when they stored the same first, so that Undo does not take it out", async () => {
    const page = openList(autosaveWait.choice, NOTHING_CHOSEN);
    page.api.stored = [SUGGESTED];

    page.field.suggest([SUGGESTED], []);
    await wait(LONG);

    expect(page.saves).toEqual([]);
    expect(page.field.store.getState().suggestion).toBe("declined");
  });

  it("can still be taken out when it was stored without an answer", async () => {
    const page = openList(autosaveWait.choice, NOTHING_CHOSEN);
    page.api.outcome = "stored but lost";
    page.field.suggest([SUGGESTED], []);
    await wait(LONG);
    expect(page.view().error).toBe(FAILURE);

    page.field.leave();
    await wait(LONG);

    expect(page.view().error).toBeNull();
    expect(page.field.store.getState().suggestion).toBe("taken");
  });

  it("stays in the list when it was stored without an answer and others added to it since", async () => {
    const page = openList(autosaveWait.choice, NOTHING_CHOSEN);
    page.api.outcome = "stored but lost";
    page.field.suggest([SUGGESTED], []);
    await wait(LONG);
    page.api.stored = [SUGGESTED, "theirs"];

    page.field.leave();
    await wait(LONG);

    expect(page.api.stored).toEqual([SUGGESTED, "theirs"]);
    expect(page.shown()).toEqual([SUGGESTED, "theirs"]);
  });
});

describe("going back to an earlier value", () => {
  it("shows what others stored since, and never calls that saved", async () => {
    const page = openList(autosaveWait.choice, TEXT);
    page.api.stored = ["theirs"];

    page.field.fill(["mine from before"]);
    await wait(0);

    expect(page.shown()).toEqual(["theirs"]);
    expect(page.saves).toEqual([]);
    expect(page.view().status).toBe("idle");
  });
});

// As "Write it from my website" does it, which takes up to a minute.
describe("a suggestion in the place of what is there", () => {
  const isTheirs = (entry: string) => entry.startsWith("them ");

  it.each([
    ["a text", TEXT],
    ["a list", KEYWORDS],
  ])(
    "never takes the place of what came since it was asked for, nor does Undo: %s",
    async (_name, list) => {
      await fc.assert(
        fc.asyncProperty(fc.array(rewriteStep, { maxLength: 30, size: "max" }), async (steps) => {
          const page = openList(autosaveWait.choice, list);
          const { api, field, refresh, saves, shown, view } = page;
          const phase = () => field.store.getState().suggestion;
          const canUndo = () => phase() === "taken" || phase() === "waiting";
          let asked: Asked | undefined;
          let given: Asked | undefined;
          let written = "";
          let doneSince: "edit" | "nothing" | "undo" = "nothing";
          let seen = 0;

          // What each save since the last look did to the entries of others.
          const look = () => {
            for (const { stored, value } of saves.slice(seen)) {
              const lost = stored.filter((entry) => isTheirs(entry) && !value.includes(entry));

              if (value.includes(written) && !stored.includes(written)) {
                // What I add to it on my screen makes all of it my choice.
                if (doneSince !== "edit") {
                  expect(value).toEqual([written]);
                  expect(lost.filter((entry) => given?.since.includes(entry))).toEqual([]);
                }
              } else if (doneSince === "undo") {
                expect(lost, "Undo").toEqual([]);
              }
            }

            seen = saves.length;
          };

          for (const [index, taken] of steps.entries()) {
            look();

            if (taken.kind === "write") {
              const entry = `${taken.by} ${String(index)}`;

              if (taken.by === "me") {
                field.change(list === TEXT ? [entry] : [...shown(), entry]);
                doneSince = "edit";
              } else {
                api.stored = list === TEXT ? [entry] : [...api.stored, entry];
                asked?.since.push(entry);
                given?.since.push(entry);
              }
            } else if (taken.kind === "ask") {
              // The page offers to undo the last one instead.
              asked = canUndo()
                ? undefined
                : { over: savableValue(field.store.getState(), { merge: list.merge }), since: [] };
            } else if (taken.kind === "answer") {
              if (asked !== undefined) {
                given = asked;
                asked = undefined;
                doneSince = "nothing";
                written = `written ${String(index)}`;
                field.suggest([written], given.over);
                await wait(0);
              }
            } else if (taken.kind === "undo") {
              await wait(0);

              if (given !== undefined && canUndo()) {
                // Before it was taken, only the user's own last change is on its way.
                doneSince = phase() === "taken" ? "undo" : "nothing";
                field.fill(given.over);
              }
            } else {
              await play(page, taken);
            }
          }

          api.outcome = "ok";
          await wait(LONG);
          field.leave();
          await wait(LONG);
          look();
          refresh();

          expect(shown()).toEqual(api.stored);
          expect(view()).toMatchObject({ error: null, isUnsaved: false, status: "idle" });
          leavePage();
        }),
        { numRuns: 1000 },
      );
    },
  );
});

// The first description of a product, whose save starts paid work.
describe("a held text", () => {
  const writeStep = fc.record({ by, kind: fc.constant("write" as const) });
  const heldStep = fc.oneof(
    { arbitrary: writeStep, weight: 3 },
    {
      arbitrary: fc.constantFrom(
        { kind: "press" as const },
        { kind: "suggest" as const },
        { kind: "undo" as const },
      ),
      weight: 4,
    },
    { arbitrary: sharedStep, weight: 6 },
  );

  it("goes out only with a press, over nothing that the page had not heard of, and never gets lost", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(heldStep, { maxLength: 30, size: "max" }), async (steps) => {
        const page = openList(autosaveWait.text, { ...TEXT, start: [] }, true);
        const { api, field, refresh, saves, shown, view } = page;
        const isSuggested = () => ["taken", "waiting"].includes(field.store.getState().suggestion);
        // What each press agreed to, until it is answered.
        let presses: StoredChange[] = [];
        // The last text that was typed and not stored, and the one that Undo brings back.
        let typed: string[] = [];
        let replaced: string[] = [];
        let seen = 0;

        const look = () => {
          for (const { stored, value } of saves.slice(seen)) {
            const agreed = presses.findLast((press) => press.value.join() === value.join());
            expect(agreed?.stored).toEqual(
              expect.arrayContaining(stored.filter((entry) => entry.startsWith("them "))),
            );
            typed = [];
          }

          seen = saves.length;

          if (typed.length > 0) {
            expect(isSuggested() ? replaced : shown()).toEqual(typed);
            expect(view().isUnsaved || view().status === "saving").toBe(true);
          }
        };

        for (const [index, taken] of steps.entries()) {
          if (taken.kind === "write") {
            const text = [`${taken.by} ${String(index)}`];

            if (taken.by === "me") {
              typed = text;
              field.change(text);
            } else {
              api.stored = text;
            }
          } else if (taken.kind === "press") {
            if (view().isHeld) {
              presses.push({ stored: field.store.getState().saved, value: shown() });
              field.submit();
            }
          } else if (taken.kind === "suggest") {
            if (!isSuggested()) {
              const { draft, saved } = field.store.getState();
              replaced = draft;
              field.suggest([`written ${String(index)}`], draft, true, saved);
            }
          } else if (taken.kind === "undo") {
            if (isSuggested()) {
              field.fill(replaced);
            }
          } else {
            await play(page, taken);
          }

          await wait(0);
          look();

          if (!field.store.getState().isSending) {
            presses = [];
          }
        }

        api.outcome = "ok";
        await wait(LONG);
        look();
        api.stored = ["the last one"];
        refresh();
        look();
        leavePage();
        await wait(LONG);
        look();
      }),
      { numRuns: 1000 },
    );
  });
});

describe("another editor who changes the list while a save is on its way", () => {
  const ANSWER_MS = 700;

  async function sendMine(outcome: Outcome) {
    const page = openList(autosaveWait.choice);
    page.api.answerMs = ANSWER_MS;
    page.api.outcome = outcome;
    page.field.change([...START, "mine"]);
    void page.field.flush();
    await wait(0);
    expect(page.api.stored).toEqual([...START, "mine"]);

    return page;
  }

  it.each<Outcome>(["ok", "stored but lost"])(
    "shows after it, and does not get back what I then remove: %s",
    async (outcome) => {
      const page = await sendMine(outcome);

      page.api.stored = [...page.api.stored, "theirs"];
      page.refresh();
      page.field.leave();
      expect(page.shown(), "nothing changes under a save").toEqual([...START, "mine"]);
      await wait(ANSWER_MS);
      expect(page.shown()).toEqual([...START, "mine", "theirs"]);

      page.field.change([...START, "mine"]);
      page.field.leave();
      await wait(LONG);

      expect(page.api.stored).toEqual([...START, "mine"]);
      expect(page.shown()).toEqual([...START, "mine"]);
      expect(page.view()).toMatchObject({ error: null, isUnsaved: false });
    },
  );

  it("shows also when what was on its way is undone", async () => {
    const page = await sendMine("ok");

    page.field.change(START);
    page.api.stored = [...START, "theirs"];
    page.refresh();
    page.field.leave();
    await wait(LONG);
    expect(page.shown()).toEqual([...START, "theirs"]);

    page.field.change(START);
    page.field.leave();
    await wait(LONG);

    expect(page.api.stored).toEqual(START);
  });

  it("gives way to mine when both of us left the All that they had chosen", async () => {
    const page = openList(autosaveWait.choice, INDUSTRIES);
    page.api.stored = [];
    page.refresh();
    expect(page.shown()).toEqual([]);

    page.api.stored = ["theirs"];
    page.field.change(["mine"]);
    await wait(LONG);

    expect(page.api.stored).toEqual(["mine"]);
  });

  it("gives way to mine when both of us left the All that I had chosen", async () => {
    const page = openList(autosaveWait.choice, INDUSTRIES);
    page.api.answerMs = ANSWER_MS;
    page.field.change([]);
    page.field.leave();
    await wait(0);
    expect(page.api.stored).toEqual([]);

    page.api.stored = ["theirs"];
    page.refresh();
    page.field.change(["mine"]);
    await wait(LONG);

    expect(page.api.stored).toEqual(["mine"]);
  });
});

describe("a save of my industries whose answer got lost", () => {
  async function loseAnswer(outcome: Outcome) {
    const page = openList(autosaveWait.choice, INDUSTRIES);
    page.api.outcome = outcome;
    page.field.change([]);
    page.field.leave();
    await wait(0);

    return page;
  }

  it("does not drop theirs next to my new choice when it never arrived", async () => {
    const page = await loseAnswer("never arrived");

    page.api.stored = ["theirs"];
    page.field.change(["mine"]);
    await wait(LONG);

    expect(page.api.stored).toEqual(["theirs", "mine"]);
  });

  it("does not drop what they added to my choice when it was stored", async () => {
    const page = openList(autosaveWait.choice, { ...INDUSTRIES, start: [] });
    page.api.outcome = "stored but lost";
    page.field.change(["mine"]);
    page.field.leave();
    await wait(0);
    expect(page.api.stored).toEqual(["mine"]);

    page.api.stored = ["mine", "theirs"];
    page.field.change(["mine", "mine too"]);
    await wait(LONG);

    expect(page.api.stored).toEqual(["mine", "theirs", "mine too"]);
  });

  it("lets my choice hold when both of us left the All that I chose", async () => {
    const page = await loseAnswer("stored but lost");
    expect(page.api.stored).toEqual([]);

    page.refresh();
    page.api.stored = ["theirs"];
    page.field.change(["mine"]);
    await wait(LONG);

    expect(page.api.stored).toEqual(["mine"]);
  });
});
