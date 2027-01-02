import type { SequenceStep } from "@huglead/shared/dtos";
import {
  isSplitStep,
  pathText,
  ROOT_LINE,
  sequenceStepDefinitions,
  sidePathOf,
  splitOf,
  waitText,
  walkSequence,
} from "@huglead/shared/sequence";

export interface OutlineStep {
  id: string;
  path: string | null;
  side: OutlineStep[];
  text: string;
}

export function outlineSequence(steps: readonly SequenceStep[]): OutlineStep[] {
  const entries = walkSequence(steps);

  const outlineLine = (line: string, startPath: string | null): OutlineStep[] => {
    let path = startPath;

    return entries
      .filter((entry) => entry.line === line)
      .map(({ hasWait, step }) => {
        const { id, type, wait } = step;
        const isSplit = isSplitStep(step);
        const { name } = sequenceStepDefinitions[type];
        const one: OutlineStep = {
          id,
          path,
          side: isSplit ? outlineLine(id, pathText(step, sidePathOf(step))) : [],
          text: hasWait ? `${name}, ${waitText(wait)}` : name,
        };
        path = isSplit ? pathText(step, splitOf(step).main) : null;

        return one;
      });
  };

  return outlineLine(ROOT_LINE, null);
}
