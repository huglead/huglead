import fc from "fast-check";
import { beforeEach } from "vitest";

const REPORTED_WITHIN = 0.9;
const LONGEST_TIMER_MS = 2 ** 31 - 1;
const now = performance.now.bind(performance);

let reportsBy = now() + LONGEST_TIMER_MS;
let isUnproven = false;

beforeEach(({ task }) => {
  if (isUnproven && (task.result?.retryCount ?? 0) > 0) {
    throw new Error("A retry would try other cases and hide the property that failed before it");
  }

  isUnproven = false;
  reportsBy = now() + (task.timeout * REPORTED_WITHIN || LONGEST_TIMER_MS);
});

fc.installGlobalPlugin(() => {
  let running: unknown;
  isUnproven = true;

  return {
    decorateRun: (run) => (value) => {
      running = value;
      return run(value);
    },
    onAllRunsComplete: ({ counterexample, failed, interrupted, numRuns, numSkips, seed }) => {
      if (interrupted && counterexample === null) {
        throw new Error(
          [
            `Property ran out of time after ${String(numRuns)} tests`,
            `{ seed: ${String(seed)}, path: "${String(numRuns + numSkips)}" }`,
            `Still running: ${fc.stringify(running)}`,
          ].join("\n"),
        );
      }

      isUnproven = failed;
    },
  };
});

fc.installGlobalPlugin((...position) =>
  fc.interruptAfterTimeLimit(Math.max(reportsBy - now(), 0))(...position),
);
