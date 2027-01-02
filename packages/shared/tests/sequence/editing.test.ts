import {
  type SequenceStep,
  SequenceTemplateSchema,
  type SequenceWait,
} from "@huglead/storage-values";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  choicesAt,
  deleteCost,
  displacedSteps,
  duplicateReason,
  duplicateStep,
  entryOf,
  hasSettings,
  insertStep,
  isLocked,
  isShut,
  liftStep,
  linesOf,
  type LockedSteps,
  placesOf,
  placeStep,
  removeStep,
  ROOT_LINE,
  type SequenceEntry,
  sequenceLimits,
  SequenceStepsSchema,
  stepsOfLine,
  templateSteps,
  updateStep,
  violationsOf,
  walkSequence,
} from "../../src/sequence/index.js";
import {
  newConnect,
  newEmail,
  newFollowUp,
  newMessage,
  newPlainStep,
} from "../../src/sequence/new-steps.js";
import { sequenceStepTypes } from "../../src/sequence/steps.js";
import { startingTexts } from "../../src/sequence/texts.js";
import { waitBetween, waitFixed, waitNothing } from "../../src/sequence/waits.js";
import { anySteps } from "./any-steps.js";

type Steps = readonly SequenceStep[];

const now = waitNothing();
const NOBODY_PASSED: LockedSteps = new Set();
const PASSED = "Leads already came through here";
const FIRST = { index: 0, line: ROOT_LINE };

function entryAt(steps: Steps, number: number): SequenceEntry {
  const entry = walkSequence(steps)[number];

  if (entry === undefined) {
    throw new Error(`There is no step ${String(number)}`);
  }

  return entry;
}

function typesOf(steps: Steps): string[] {
  return walkSequence(steps).map(({ step }) => step.type);
}

function waitsOf(steps: Steps): SequenceWait[] {
  return walkSequence(steps).map(({ step }) => step.wait);
}

function idsOf(steps: Steps): string[] {
  return walkSequence(steps).map(({ step }) => step.id);
}

function sequenceOf(...waits: SequenceWait[]): SequenceStep[] {
  return waits.map((wait) => newPlainStep("like", wait));
}

const anyEdit = fc.record({
  kind: fc.constantFrom("add", "delete", "duplicate", "move"),
  first: fc.nat(),
  second: fc.nat(),
  third: fc.nat(),
});

type Edit = typeof anyEdit extends fc.Arbitrary<infer Value> ? Value : never;

function pickOne<Item>(items: readonly Item[], number: number): Item | undefined {
  return items[number % Math.max(items.length, 1)];
}

function added(steps: Steps, { first, second, third }: Edit, locked: LockedSteps): Steps {
  const line = pickOne(linesOf(steps), first) ?? ROOT_LINE;
  const index = second % ((stepsOfLine(steps, line)?.length ?? 0) + 1);
  const type = pickOne(choicesAt(steps, { index, line }, locked), third);

  return type === undefined ? steps : insertStep(steps, { index, line }, type).steps;
}

function moved(steps: Steps, entry: SequenceEntry, { second }: Edit, locked: LockedSteps): Steps {
  const free = placesOf(liftStep(steps, entry), locked).filter(({ reason }) => reason === null);

  expect(free).toContainEqual(expect.objectContaining({ index: entry.index, line: entry.line }));
  const next = pickOne(free, second)?.steps ?? steps;
  expect(idsOf(next).toSorted()).toEqual(idsOf(steps).toSorted());

  return next;
}

function deleted(steps: Steps, entry: SequenceEntry): Steps {
  const { count, steps: left } = removeStep(steps, entry);
  expect(count).toBe(idsOf(steps).length - idsOf(left).length);
  expect(deleteCost(steps, entry)).toBe(count);
  expect(idsOf(left)).not.toContain(entry.step.id);

  return left;
}

function edited(steps: Steps, edit: Edit, locked = NOBODY_PASSED): Steps {
  const entry = pickOne(walkSequence(steps), edit.first);

  if (edit.kind === "add" || entry === undefined) {
    return added(steps, edit, locked);
  }

  switch (edit.kind) {
    case "delete":
      return isLocked(locked, entry.step.id) ? steps : deleted(steps, entry);
    case "duplicate":
      return duplicateReason(steps, entry, locked) === null
        ? duplicateStep(steps, entry).steps
        : steps;
    case "move":
      return moved(steps, entry, edit, locked);
  }
}

describe("any row of edits", () => {
  it("breaks no rule, repeats no id and can always be saved", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SequenceTemplateSchema.options),
        fc.array(anyEdit, { maxLength: 25 }),
        (template, edits) => {
          edits.reduce<Steps>((steps, edit) => {
            const next = edited(steps, edit);

            expect(violationsOf(next)).toEqual([]);
            expect(new Set(idsOf(next)).size).toBe(idsOf(next).length);
            expect(SequenceStepsSchema.safeParse(next).error).toBeUndefined();

            return next;
          }, templateSteps(template));
        },
      ),
    );
  });

  it("never makes steps worse that break a rule already", () => {
    fc.assert(
      fc.property(anySteps, anyEdit, (steps, edit) => {
        expect(violationsOf(edited(steps, edit)).length).toBeLessThanOrEqual(
          violationsOf(steps).length,
        );
      }),
    );
  });

  it("leaves the steps that leads came to where they are", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...SequenceTemplateSchema.options),
        fc.nat({ max: 4 }),
        fc.array(anyEdit, { maxLength: 10 }),
        (template, passedCount, edits) => {
          const start = templateSteps(template);
          const passed = start.slice(0, passedCount).map(({ id }) => id);
          const locked = new Set(passed);
          const last = edits.reduce<Steps>((steps, edit) => {
            const next = edited(steps, edit, locked);
            expect(displacedSteps(steps, next).filter((id) => locked.has(id))).toEqual([]);

            return next;
          }, start);

          expect(last.slice(0, passed.length).map(({ id }) => id)).toEqual(passed);
        },
      ),
    );
  });
});

describe("adding a step", () => {
  it("offers only what may stand there", () => {
    const connect = newConnect(now, { side: [newPlainStep("withdraw", now)] });
    const steps = [connect, newMessage(now)];

    expect(choicesAt([], FIRST)).toEqual([
      "connect",
      "visit",
      "like",
      "comment",
      "follow",
      "email",
    ]);
    expect(choicesAt(steps, FIRST)).toEqual(["visit", "like", "comment", "follow", "email"]);
    expect(choicesAt(steps, { index: 1, line: ROOT_LINE })).toEqual([
      "message",
      "visit",
      "like",
      "comment",
      "email",
    ]);
    expect(choicesAt(steps, { index: 0, line: connect.id })).toEqual([
      "visit",
      "like",
      "comment",
      "follow",
      "email",
    ]);
    expect(choicesAt(steps, { index: 0, line: "elsewhere" })).toEqual([]);
  });

  it("offers nothing once the sequence is full", () => {
    const full = Array.from({ length: sequenceLimits.MAX_STEPS }, () => newPlainStep("like", now));

    expect(choicesAt(full.slice(1), FIRST)).toContain("like");
    expect(choicesAt(full, FIRST)).toEqual([]);
    expect(duplicateReason(full.slice(1), entryAt(full.slice(1), 3))).toBeNull();
    expect(duplicateReason(full, entryAt(full, 3))).toBe("A sequence has at most 40 steps");
  });

  it("starts a new first step right away and lets the old one wait a day", () => {
    expect(waitsOf(insertStep(sequenceOf(now, waitFixed(3)), FIRST, "visit").steps)).toEqual([
      waitNothing(),
      waitFixed(1),
      waitFixed(3),
    ]);
    expect(waitsOf(insertStep(sequenceOf(waitFixed(5)), FIRST, "visit").steps)).toEqual([
      waitNothing(),
      waitFixed(5),
    ]);
    expect(waitsOf(insertStep([], FIRST, "email").steps)).toEqual([waitNothing()]);
  });

  it("lets a step anywhere else wait a day, and names it", () => {
    const steps = sequenceOf(now);
    const { id, steps: next } = insertStep(steps, { index: 1, line: ROOT_LINE }, "connect");

    expect(next.map((step) => step.id)).toEqual([steps[0]?.id, id]);
    expect(waitsOf(next)).toEqual([now, waitFixed(1)]);
  });
});

describe("deleting a step", () => {
  it("gives its timing to whoever takes its place", () => {
    const [visit, like, connect, ...rest] = templateSteps("warm");

    if (visit === undefined || like === undefined || connect === undefined) {
      throw new Error("The warm intro has more steps");
    }

    const steps = [visit, like, connect, ...rest];
    const { count, steps: left } = removeStep(steps, entryAt(steps, 2));

    expect(typesOf(left)).toEqual(["visit", "like", "email"]);
    expect(left[2]?.wait).toEqual(connect.wait);
    expect(count).toBe(3);
    expect(removeStep(steps, entryAt(steps, 1)).steps[1]?.wait).toEqual(like.wait);
  });

  it("makes the first follow-up the email when its email goes", () => {
    const email = { ...newEmail(now), subject: "Hello {company}" };
    const steps = [email, newFollowUp(waitFixed(2)), newFollowUp(waitFixed(3))];
    const { count, steps: left } = removeStep(steps, entryAt(steps, 0));

    expect(count).toBe(1);
    expect(typesOf(left)).toEqual(["email", "followup"]);
    expect(left[0]).toMatchObject({ id: steps[1]?.id, subject: "Hello {company}", wait: now });
  });

  it("makes a follow-up under an answer the email when nothing else is left to follow", () => {
    const steps = [{ ...newEmail(now), side: [newFollowUp(now)] }];
    expect(removeStep(steps, entryAt(steps, 0)).steps).toEqual([]);

    const connect = newConnect(now, { side: [newFollowUp(now)] });
    const nested = [newEmail(now), connect];
    const { steps: left } = removeStep(nested, entryAt(nested, 0));

    expect(typesOf(left)).toEqual(["connect", "email"]);
    expect(walkSequence(left)[1]?.step).toMatchObject({ subject: startingTexts.subject });
  });

  it("keeps an earlier email's follow-ups", () => {
    const steps = [newEmail(now), newEmail(now), newFollowUp(now)];
    expect(typesOf(removeStep(steps, entryAt(steps, 1)).steps)).toEqual(["email", "followup"]);
  });
});

describe("duplicating a step", () => {
  it("puts a copy below it, without what hangs under its answer", () => {
    const steps = [{ ...newEmail(now), side: [newPlainStep("like", now)] }, newFollowUp(now)];
    const { id, steps: next } = duplicateStep(steps, entryAt(steps, 0));

    expect(typesOf(next)).toEqual(["email", "like", "email", "followup"]);
    expect(entryOf(next, id)).toMatchObject({ index: 1, step: { side: [], wait: waitFixed(1) } });
  });

  it("keeps a wait that is one", () => {
    const steps = sequenceOf(waitBetween(2, 4, "hours"));
    expect(waitsOf(duplicateStep(steps, entryAt(steps, 0)).steps)).toEqual([
      waitBetween(2, 4, "hours"),
      waitBetween(2, 4, "hours"),
    ]);
  });

  it("isn't possible for what a lead gets once", () => {
    const steps = [newConnect(now), newPlainStep("visit", now)];
    expect(duplicateReason(steps, entryAt(steps, 0))).toBe("They are connected here");
    expect(duplicateReason(steps, entryAt(steps, 1))).toBeNull();
  });
});

describe("moving a step", () => {
  it("says at every place whether it may stand there", () => {
    const connect = newConnect(now);
    const message = newMessage(waitFixed(1));
    const visit = newPlainStep("visit", waitFixed(2));
    const steps = [connect, message, visit];

    expect(
      placesOf(liftStep(steps, entryAt(steps, 1))).map(({ index, line, reason }) => [
        line === ROOT_LINE ? "root" : "side",
        index,
        reason,
      ]),
    ).toEqual([
      ["root", 0, "Only after they accept"],
      ["root", 1, null],
      ["root", 2, null],
      ["side", 0, "Only after they accept"],
    ]);
    expect(
      placesOf(liftStep(steps, entryAt(steps, 0))).map(({ index, reason }) => [index, reason]),
    ).toEqual([
      [0, null],
      [1, "Message: only after they accept"],
      [2, "Message: only after they accept"],
      [0, "Message: only after they accept"],
    ]);
  });

  it("leaves Right away at the first place", () => {
    const steps = sequenceOf(now, waitFixed(2), waitFixed(3));
    const down = liftStep(steps, entryAt(steps, 0));
    const up = liftStep(steps, entryAt(steps, 2));

    expect(waitsOf(placeStep(down, { index: 2, line: ROOT_LINE }))).toEqual([
      now,
      waitFixed(3),
      waitFixed(2),
    ]);
    expect(waitsOf(placeStep(up, FIRST))).toEqual([now, waitFixed(3), waitFixed(2)]);
    expect(waitsOf(placeStep(up, { index: 1, line: ROOT_LINE }))).toEqual([
      now,
      waitFixed(3),
      waitFixed(2),
    ]);
    expect(placeStep(down, FIRST)).toEqual(steps);
  });

  it("keeps the waits when no step has to start right away", () => {
    const steps = sequenceOf(waitFixed(1), waitFixed(2));
    expect(waitsOf(placeStep(liftStep(steps, entryAt(steps, 1)), FIRST))).toEqual([
      waitFixed(2),
      waitFixed(1),
    ]);
  });

  it("takes along what hangs under its answer", () => {
    const connect = newConnect(now, { side: [newPlainStep("withdraw", now)] });
    const steps = [newPlainStep("visit", now), connect];
    const placed = placeStep(liftStep(steps, entryAt(steps, 1)), FIRST);

    expect(typesOf(placed)).toEqual(["connect", "withdraw", "visit"]);
  });
});

describe("a step that leads came to", () => {
  const [first, second, third] = [newPlainStep("visit", now), newMessage(now), newEmail(now)];
  const steps = [newConnect(now), first, second, third];
  const locked = new Set([steps[0]?.id ?? "", first.id]);

  it("shuts every place above the last one", () => {
    const places = [0, 1, 2, 3, 4].map((index) => ({ index, line: ROOT_LINE }));

    expect(places.map((place) => isShut(steps, place, locked))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(isShut(steps, { index: 0, line: "elsewhere" }, locked)).toBe(false);
    expect(choicesAt(steps, FIRST, locked)).toEqual([]);
    expect(duplicateReason(steps, entryAt(steps, 0), locked)).toBe(PASSED);
  });

  it("stays, and nothing goes in front of it", () => {
    const reasons = (number: number) =>
      placesOf(liftStep(steps, entryAt(steps, number)), locked)
        .filter(({ line }) => line === ROOT_LINE)
        .map(({ reason }) => reason);

    expect(reasons(1)).toEqual([PASSED, null, PASSED, PASSED]);
    expect(reasons(3)).toEqual([PASSED, PASSED, null, null]);
  });
});

describe("the steps that a change puts somewhere else", () => {
  const withdraw = newPlainStep("withdraw", now);
  const [visit, like] = [newPlainStep("visit", now), newPlainStep("like", now)];
  const connect = newConnect(now, { side: [withdraw] });
  const steps = [visit, connect, like];

  it("are those below it, those on another path and those that are gone", () => {
    expect(displacedSteps(steps, [visit, connect, newEmail(now), like])).toEqual([like.id]);
    expect(displacedSteps(steps, [connect, like])).toEqual([visit.id, connect.id, like.id]);
    expect(displacedSteps(steps, [visit, { ...connect, side: [] }, like, { ...withdraw }])).toEqual(
      [withdraw.id],
    );
    expect(displacedSteps(steps, [visit, connect, { ...newEmail(now), id: like.id }])).toEqual([
      like.id,
    ]);
  });

  it("are none when only settings changed, or something came behind the last one", () => {
    const settings = { ...connect, within: 3 };
    expect(displacedSteps(steps, [visit, settings, like, newEmail(now)])).toEqual([]);
    expect(displacedSteps([], steps)).toEqual([]);
  });
});

describe("setting up a step", () => {
  it("is possible for every step that writes something or waits for an answer", () => {
    expect(sequenceStepTypes.filter(hasSettings)).toEqual([
      "connect",
      "message",
      "comment",
      "email",
      "followup",
    ]);
  });

  it("changes that step wherever it stands", () => {
    const withdraw = newPlainStep("withdraw", now);
    const steps = [newConnect(now, { side: [withdraw] }), newEmail(now)];
    const wait = waitBetween(2, 3);
    const next = updateStep(steps, withdraw.id, { wait });

    expect(entryOf(next, withdraw.id)?.step).toEqual({ ...withdraw, wait });
    expect(updateStep(next, withdraw.id, { wait: now })).toEqual(steps);
    expect(updateStep(steps, steps[1]?.id ?? "", { format: "html", html: "<p>Hi</p>" })[1]).toEqual(
      { ...steps[1], format: "html", html: "<p>Hi</p>" },
    );
  });
});
