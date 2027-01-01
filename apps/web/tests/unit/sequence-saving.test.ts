// @vitest-environment happy-dom
import { errors, httpStatus } from "@huglead/shared/constants";
import type { SequenceDto, SequenceStep } from "@huglead/shared/dtos";
import { templateSteps, updateStep } from "@huglead/shared/sequence";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/lib/api-response";
import { SequenceSaver, type SequenceSave } from "../../src/lib/sequence-saving";
import {
  finishSaves,
  hasUnfinishedSaves,
  unsavedChangesStore,
} from "../../src/lib/unsaved-changes";
import { NO_LEADS, sequenceFixture } from "../support/sequence-fixture";

const ANSWER_MS = 200;
const TYPING_MS = 1500;
const LONG_MS = 60_000;
const FIELD = "visit/wait";
const VISIT = templateSteps("warm").slice(0, 1);

type Refusal = "down" | "lost";

interface History {
  future: readonly number[];
  minute: number;
  past: readonly number[];
}

function stepsAt(minute: number): SequenceStep[] {
  const [visit] = VISIT;

  return visit === undefined
    ? []
    : updateStep(VISIT, visit.id, {
        wait: { ...visit.wait, kind: "fixed", n: minute, unit: "minutes" },
      });
}

function minuteOf(steps: readonly SequenceStep[]): number {
  return steps[0]?.wait.n ?? 0;
}

function changedTo({ minute, past }: History, next: number): History {
  return { future: [], minute: next, past: [...past, minute] };
}

function undone({ future, minute, past }: History): History {
  const to = past.at(-1);
  return to === undefined
    ? { future, minute, past }
    : { future: [...future, minute], minute: to, past: past.slice(0, -1) };
}

function redone({ future, minute, past }: History): History {
  const to = future.at(-1);
  return to === undefined
    ? { future, minute, past }
    : { future: future.slice(0, -1), minute: to, past: [...past, minute] };
}

function createServer(start: Partial<History> = {}) {
  const asked: string[] = [];
  const refusals: Refusal[] = [];
  let history: History = { future: [], minute: 1, past: [], ...start };
  let version = 1;

  const stored = (): SequenceDto =>
    sequenceFixture({
      canRedo: history.future.length > 0,
      canUndo: history.past.length > 0,
      steps: stepsAt(history.minute),
      version,
    });
  const store = (next: History) => {
    history = next;
    version += 1;
  };
  const answer = <T>(give: () => T): Promise<T> =>
    new Promise((resolve, reject) => {
      setTimeout(() => {
        try {
          resolve(give());
        } catch (err) {
          reject(err);
        }
      }, ANSWER_MS);
    });
  const save = (request: SequenceSave): Promise<SequenceDto> =>
    answer(() => {
      asked.push(
        request.kind === "change" ? `change to ${String(minuteOf(request.steps))}` : request.kind,
      );
      const refusal = refusals.shift();

      if (refusal === "down") {
        throw new TypeError("Failed to fetch");
      }

      if (request.version !== version) {
        throw new ApiError(errors.SEQUENCE_CHANGED, httpStatus.CONFLICT);
      }

      switch (request.kind) {
        case "change":
          store(changedTo(history, minuteOf(request.steps)));
          break;
        case "undo":
          store(undone(history));
          break;
        case "redo":
          store(redone(history));
          break;
      }

      if (refusal === "lost") {
        throw new TypeError("Failed to fetch");
      }

      return stored();
    });

  return {
    asked,
    changeElsewhere: (minute: number) => store(changedTo(history, minute)),
    history: () => history,
    load: vi.fn(() => answer(stored)),
    refusals,
    save: vi.fn(save),
    stored,
  };
}

type Server = ReturnType<typeof createServer>;

function openSaver(server: Server, sequence: Partial<SequenceDto> = {}) {
  const onFailed = vi.fn<(retry: () => void) => void>();
  const onNewer = vi.fn<() => void>();
  const onOutdated = vi.fn<(text: string) => void>();
  const saver = new SequenceSaver(
    { ...server.stored(), ...sequence },
    {
      loadNewest: server.load,
      onFailed,
      onNewer,
      onOutdated,
      save: server.save,
    },
  );

  return {
    close: saver.open(),
    onFailed,
    onNewer,
    onOutdated,
    retry: () => onFailed.mock.lastCall?.[0](),
    saver,
    seen: () => {
      const { canRedo, canUndo, steps } = saver.store.getState();
      return { canRedo, canUndo, minute: minuteOf(steps) };
    },
  };
}

function settle(ms = LONG_MS): Promise<unknown> {
  return vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("saving", () => {
  it("shows an edit at once, and saves the edits one after the other", async () => {
    const server = createServer();
    const { saver, seen } = openSaver(server);

    saver.change(stepsAt(2));
    saver.change(stepsAt(3));

    expect(seen()).toEqual({ canRedo: false, canUndo: true, minute: 3 });
    expect(hasUnfinishedSaves(unsavedChangesStore.getState())).toBe(true);
    await settle(ANSWER_MS);
    expect(server.asked).toEqual(["change to 2"]);
    await settle();
    expect(server.asked).toEqual(["change to 2", "change to 3"]);
    expect(server.history()).toEqual({ future: [], minute: 3, past: [1, 2] });
    expect(hasUnfinishedSaves(unsavedChangesStore.getState())).toBe(false);
  });

  it("saves a stretch of typing as one action, 1.5 seconds after the last key", async () => {
    const server = createServer();
    const { saver } = openSaver(server);

    saver.change(stepsAt(2), FIELD);
    await settle(TYPING_MS - 1);
    saver.change(stepsAt(3), FIELD);
    await settle(TYPING_MS - 1);
    expect(server.save).not.toHaveBeenCalled();

    await settle();
    expect(server.asked).toEqual(["change to 3"]);
  });

  it("saves the typing before anything else, and when the field is left", async () => {
    const server = createServer();
    const { saver } = openSaver(server);

    saver.change(stepsAt(2), FIELD);
    saver.change(stepsAt(3), "visit/other");
    saver.flush();
    saver.change(stepsAt(4), FIELD);
    saver.undo();
    await settle();

    expect(server.asked).toEqual(["change to 2", "change to 3", "change to 4", "undo"]);
    expect(server.history()).toEqual({ future: [4], minute: 3, past: [1, 2] });
  });

  it("doesn't save typing that was taken back", async () => {
    const server = createServer();
    const { saver, seen } = openSaver(server);

    saver.change(stepsAt(2), FIELD);
    saver.change(stepsAt(1), FIELD);
    await settle();

    expect(server.save).not.toHaveBeenCalled();
    expect(seen()).toEqual({ canRedo: false, canUndo: false, minute: 1 });
    expect(hasUnfinishedSaves(unsavedChangesStore.getState())).toBe(false);
  });

  it("saves the typing when the tab is hidden, when the page closes and before leaving", async () => {
    const server = createServer();
    const { close, saver } = openSaver(server);
    const visibility = vi.spyOn(document, "visibilityState", "get");

    saver.change(stepsAt(2), FIELD);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(ANSWER_MS);
    expect(server.asked).toEqual([]);
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(ANSWER_MS);
    expect(server.asked).toEqual(["change to 2"]);

    saver.change(stepsAt(3), FIELD);
    const areSaved = finishSaves();
    await settle(ANSWER_MS);
    await expect(areSaved).resolves.toBe(true);
    expect(server.asked).toEqual(["change to 2", "change to 3"]);

    saver.change(stepsAt(4), FIELD);
    close();
    await settle(ANSWER_MS);
    expect(server.asked).toEqual(["change to 2", "change to 3", "change to 4"]);
  });
});

describe("the version to start with", () => {
  it("has every change in it, the unfinished typing too", async () => {
    const server = createServer();
    const { saver } = openSaver(server);
    await expect(saver.savedVersion()).resolves.toBe(1);

    saver.change(stepsAt(2));
    saver.change(stepsAt(3), FIELD);
    const version = saver.savedVersion();
    await settle();

    await expect(version).resolves.toBe(3);
    expect(server.history().minute).toBe(3);
  });

  it("is missing when a change got lost on the way, and has it in it the next time", async () => {
    const server = createServer();
    server.refusals.push("down");
    const { onFailed, saver, seen } = openSaver(server);

    saver.change(stepsAt(2));
    const version = saver.savedVersion();
    await settle();
    await expect(version).resolves.toBeNull();
    expect(onFailed).toHaveBeenCalledOnce();
    expect(seen().minute).toBe(1);

    const next = saver.savedVersion();
    await settle();
    await expect(next).resolves.toBe(2);
    expect(server.history().minute).toBe(2);
    expect(seen().minute).toBe(2);
  });

  it.each<[string, number, (saver: SequenceSaver, server: Server) => void]>([
    ["a new change", 4, (saver) => saver.change(stepsAt(4))],
    [
      "typing that was taken back",
      1,
      (saver) => {
        saver.change(stepsAt(4), FIELD);
        saver.change(stepsAt(1), FIELD);
      },
    ],
    [
      "a newer version",
      7,
      (saver, server) => {
        server.changeElsewhere(7);
        saver.receive(server.stored());
      },
    ],
  ])("leaves a lost change out after %s", async (_replacement, minute, replace) => {
    const server = createServer();
    server.refusals.push("down");
    const { saver } = openSaver(server);
    saver.change(stepsAt(2));
    await settle();

    replace(saver, server);
    const version = saver.savedVersion();
    await settle();

    await expect(version).resolves.toBe(server.stored().version);
    expect(server.history().minute).toBe(minute);
  });
});

describe("undo and redo", () => {
  it("show at once what this page knows, and ask for what is older", async () => {
    const server = createServer({ minute: 5, past: [3, 4] });
    const { saver, seen } = openSaver(server);
    saver.change(stepsAt(6));

    saver.undo();
    expect(seen()).toEqual({ canRedo: true, canUndo: true, minute: 5 });
    saver.undo();
    expect(seen()).toMatchObject({ minute: 5 });
    saver.undo();
    saver.change(stepsAt(9));
    expect(saver.store.getState().isCatchingUp).toBe(true);
    await settle();

    expect(server.asked).toEqual(["change to 6", "undo", "undo"]);
    expect(seen()).toEqual({ canRedo: true, canUndo: true, minute: 4 });

    saver.redo();
    saver.redo();
    await settle();
    expect(seen()).toEqual({ canRedo: false, canUndo: true, minute: 6 });
  });

  it("do nothing where there is nothing to go to", async () => {
    const server = createServer();
    const { saver, seen } = openSaver(server);

    saver.undo();
    saver.redo();
    await settle();

    expect(server.save).not.toHaveBeenCalled();
    expect(seen()).toEqual({ canRedo: false, canUndo: false, minute: 1 });
  });

  it("an edit after an undo drops what could be redone", async () => {
    const server = createServer();
    const { saver, seen } = openSaver(server);

    saver.change(stepsAt(2));
    saver.undo();
    saver.change(stepsAt(3));
    expect(seen()).toEqual({ canRedo: false, canUndo: true, minute: 3 });
    await settle();

    expect(server.history()).toEqual({ future: [], minute: 3, past: [1] });
  });
});

describe("somebody else's changes", () => {
  it("replace an edit that was made on older steps", async () => {
    const server = createServer();
    const { onFailed, onOutdated, saver, seen } = openSaver(server);
    server.changeElsewhere(7);

    saver.change(stepsAt(2));
    saver.change(stepsAt(3));
    const areSaved = finishSaves();
    await settle();

    expect(onOutdated).toHaveBeenCalledExactlyOnceWith(
      "Somebody else changed the steps. This is the newest version.",
    );
    expect(onFailed).not.toHaveBeenCalled();
    expect(server.asked).toEqual(["change to 2"]);
    expect(seen()).toEqual({ canRedo: false, canUndo: true, minute: 7 });
    await expect(areSaved).resolves.toBe(false);
  });

  it.each([
    [errors.SEQUENCE_STARTED, "Somebody else is done editing."],
    [errors.SEQUENCE_STEP_PASSED, "Leads already came through here."],
  ])("replace an edit that %s refuses, and say why", async (code, text) => {
    const server = createServer();
    const { onFailed, onOutdated, saver, seen } = openSaver(server, { isEditing: true });
    server.changeElsewhere(7);
    server.save.mockRejectedValueOnce(new ApiError(code, httpStatus.CONFLICT));

    saver.change(stepsAt(2));
    await settle();

    expect(onOutdated).toHaveBeenCalledExactlyOnceWith(text);
    expect(onFailed).not.toHaveBeenCalled();
    expect(seen()).toMatchObject({ minute: 7 });
  });

  it("can't be shown when they couldn't be loaded, so the last saved steps come back", async () => {
    const server = createServer();
    const { onFailed, onOutdated, saver, seen } = openSaver(server);
    server.changeElsewhere(7);
    server.load.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    saver.change(stepsAt(2));
    await settle();

    expect(onOutdated).not.toHaveBeenCalled();
    expect(onFailed).toHaveBeenCalledOnce();
    expect(seen()).toMatchObject({ minute: 1 });
  });

  it("are taken over when the page loads again, but never over an unsaved edit", async () => {
    const server = createServer();
    const { onNewer, saver, seen } = openSaver(server);
    const older = server.stored();

    saver.receive({ ...older, leads: { ...NO_LEADS, checkedLeads: 5 } });
    expect(saver.store.getState().leads.checkedLeads).toBe(5);
    expect(onNewer).not.toHaveBeenCalled();

    server.changeElsewhere(7);
    saver.receive(server.stored());
    expect(seen()).toEqual({ canRedo: false, canUndo: true, minute: 7 });

    saver.receive(older);
    expect(seen()).toMatchObject({ minute: 7 });

    saver.change(stepsAt(8), FIELD);
    saver.receive({ ...server.stored(), steps: stepsAt(9), version: 9 });
    expect(seen()).toMatchObject({ minute: 8 });
    expect(onNewer).toHaveBeenCalledOnce();
    await settle();
    expect(server.history().minute).toBe(8);
  });

  it("show when the answer to a save has other steps than this page", async () => {
    const server = createServer();
    const { saver, seen } = openSaver(server);
    server.save.mockResolvedValueOnce(sequenceFixture({ steps: stepsAt(12), version: 2 }));

    saver.change(stepsAt(2));
    await settle();

    expect(seen()).toEqual({ canRedo: false, canUndo: false, minute: 12 });
  });
});

describe("the steps that leads came to", () => {
  it("are those of the newest answer, whoever gave it", async () => {
    const server = createServer();
    const { saver } = openSaver(server, { isEditing: true, passed: ["visit"] });
    const locked = () => [...saver.store.getState().locked];
    expect(locked()).toEqual(["visit"]);

    saver.receive({ ...server.stored(), passed: ["visit", "like"] });
    expect(locked()).toEqual(["visit", "like"]);

    server.save.mockResolvedValueOnce({
      ...server.stored(),
      passed: ["visit", "like", "connect"],
      steps: stepsAt(2),
      version: 2,
    });
    saver.change(stepsAt(2));
    await settle();
    expect(locked()).toEqual(["visit", "like", "connect"]);

    saver.receive({ ...server.stored(), passed: ["visit"], version: 3 });
    expect(locked()).toEqual(["visit"]);
  });
});

describe("a save that failed", () => {
  it("brings back the last saved steps, and saves the edits with Retry", async () => {
    const server = createServer();
    const { onFailed, retry, saver, seen } = openSaver(server);
    server.refusals.push("down");

    saver.change(stepsAt(2));
    saver.change(stepsAt(3));
    const areSaved = finishSaves();
    await settle();

    await expect(areSaved).resolves.toBe(false);
    expect(onFailed).toHaveBeenCalledOnce();
    expect(seen()).toEqual({ canRedo: false, canUndo: false, minute: 1 });

    retry();
    expect(seen()).toEqual({ canRedo: false, canUndo: true, minute: 3 });
    const isRetried = finishSaves();
    await settle();
    await expect(isRetried).resolves.toBe(true);
    expect(server.history()).toEqual({ future: [], minute: 3, past: [1] });
  });

  it("keeps the older step that Undo was on the way to for Retry", async () => {
    const server = createServer({ minute: 5, past: [4] });
    const { retry, saver, seen } = openSaver(server);
    server.refusals.push("down");

    saver.undo();
    await settle();
    expect(seen()).toEqual({ canRedo: false, canUndo: true, minute: 5 });

    retry();
    await settle();
    expect(seen()).toEqual({ canRedo: true, canUndo: false, minute: 4 });
  });

  it("shows the newest steps next time when only the answer was lost", async () => {
    const server = createServer();
    const { onOutdated, retry, saver, seen } = openSaver(server);
    server.refusals.push("lost");

    saver.change(stepsAt(2));
    await settle();
    expect(seen()).toMatchObject({ minute: 1 });

    retry();
    await settle();
    expect(onOutdated).toHaveBeenCalledOnce();
    expect(seen()).toEqual({ canRedo: false, canUndo: true, minute: 2 });
  });
});

const anyMinute = fc.integer({ max: 50, min: 1 });
const anyAction = fc.oneof(
  { arbitrary: fc.record({ kind: fc.constant("change"), minute: anyMinute }), weight: 3 },
  {
    arbitrary: fc.record({
      field: fc.constantFrom("one", "two"),
      kind: fc.constant("type"),
      minute: anyMinute,
    }),
    weight: 3,
  },
  { arbitrary: fc.record({ kind: fc.constant("undo") }), weight: 3 },
  { arbitrary: fc.record({ kind: fc.constant("redo") }), weight: 2 },
  { arbitrary: fc.record({ kind: fc.constant("wait"), ms: fc.nat(2 * TYPING_MS) }), weight: 2 },
);

type Action = typeof anyAction extends fc.Arbitrary<infer Value> ? Value : never;

async function act(saver: SequenceSaver, action: Action): Promise<void> {
  switch (action.kind) {
    case "change":
      saver.change(stepsAt(action.minute));
      break;
    case "type":
      saver.change(stepsAt(action.minute), action.field);
      break;
    case "undo":
      saver.undo();
      break;
    case "redo":
      saver.redo();
      break;
    case "wait":
      await vi.advanceTimersByTimeAsync(action.ms);
      break;
  }
}

describe("any row of actions", () => {
  const start = { future: [31, 32], minute: 30, past: [28, 29] };

  it("ends with the page and the server at the same place of the same history", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(anyAction, { maxLength: 25 }), async (actions) => {
        const server = createServer(start);
        const { onFailed, onOutdated, saver, seen } = openSaver(server);

        for (const action of actions) {
          await act(saver, action);
        }

        saver.flush();
        await settle();
        const { future, minute, past } = server.history();

        expect(seen()).toEqual({ canRedo: future.length > 0, canUndo: past.length > 0, minute });
        expect(onFailed).not.toHaveBeenCalled();
        expect(onOutdated).not.toHaveBeenCalled();
        expect(hasUnfinishedSaves(unsavedChangesStore.getState())).toBe(false);
      }),
    );
  });

  it("never leaves the page with steps that the server doesn't have", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(anyAction, fc.boolean()), { maxLength: 25 }),
        async (actions) => {
          const server = createServer(start);
          const { saver, seen } = openSaver(server);

          for (const [action, isDown] of actions) {
            server.refusals.splice(0, 1, ...(isDown ? (["down"] as const) : []));
            await act(saver, action);
          }

          server.refusals.splice(0);
          saver.flush();
          await settle();

          expect(seen()).toMatchObject({ minute: server.history().minute });
        },
      ),
    );
  });
});
