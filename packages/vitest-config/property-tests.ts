import fc from "fast-check";
import { beforeEach } from "vitest";

const REPORTED_WITHIN = 0.9;
const LONGEST_TIMER_MS = 2 ** 31 - 1;
const now = performance.now.bind(performance);

let reportsBy = now() + LONGEST_TIMER_MS;
let endsBy = reportsBy;
let isUnproven = false;

beforeEach(({ task }) => {
  if (isUnproven && (task.result?.retryCount ?? 0) > 0) {
    throw new Error("A retry would try other cases and hide the property that failed before it");
  }

  const limitMs = Math.min(task.timeout || LONGEST_TIMER_MS, LONGEST_TIMER_MS);
  isUnproven = false;
  reportsBy = now() + limitMs * REPORTED_WITHIN;
  endsBy = now() + limitMs;
});

fc.installGlobalPlugin((...position) =>
  fc.interruptAfterTimeLimit(Math.max(reportsBy - now(), 0))(...position),
);

fc.installGlobalPlugin(() => {
  let lastCase: unknown = "none";
  let startedCases = 0;
  isUnproven = true;

  return {
    decorateRun: (run) => (value) => {
      lastCase = value;
      startedCases += 1;
      return run(value);
    },
    onAllRunsComplete: ({ counterexample, failed, interrupted, numRuns, seed }) => {
      if (counterexample === null && (interrupted || now() >= endsBy)) {
        throw new Error(
          [
            `Property ran out of time after ${String(numRuns)} tests`,
            `{ seed: ${String(seed)}, path: "${String(Math.max(startedCases - 1, 0))}" }`,
            `Last case started: ${fc.stringify(lastCase)}`,
          ].join("\n"),
        );
      }

      isUnproven = failed;
    },
  };
});
