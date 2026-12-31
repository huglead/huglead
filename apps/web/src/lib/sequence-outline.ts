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
        const { name } = sequenceStepDefinitions[step.type];
        const isSplit = isSplitStep(step);
        const outlined: OutlineStep = {
          id: step.id,
          path,
          side: isSplit ? outlineLine(step.id, pathText(step, sidePathOf(step))) : [],
          text: hasWait ? `${name}, ${waitText(step.wait)}` : name,
        };
        path = isSplit ? pathText(step, splitOf(step).main) : null;

        return outlined;
      });
  };

  return outlineLine(ROOT_LINE, null);
}
