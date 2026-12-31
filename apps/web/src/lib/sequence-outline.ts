import type { SequencePeopleDto, SequenceStep } from "@huglead/shared/dtos";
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

function peopleText(count: number): string {
  return count === 1 ? "1 person here" : `${count.toLocaleString("en-US")} people here`;
}

export function outlineSequence(
  steps: readonly SequenceStep[],
  people: SequencePeopleDto | null = null,
): OutlineStep[] {
  const entries = walkSequence(steps);

  const outlineLine = (line: string, startPath: string | null): OutlineStep[] => {
    let path = startPath;

    const outlined = entries
      .filter((entry) => entry.line === line)
      .map(({ hasWait, step }) => {
        const { id, type, wait } = step;
        const isSplit = isSplitStep(step);
        const texts = [
          sequenceStepDefinitions[type].name,
          ...(hasWait ? [waitText(wait)] : []),
          ...(people === null ? [] : [peopleText(people.steps[id] ?? 0)]),
        ];
        const one: OutlineStep = {
          id,
          path,
          side: isSplit ? outlineLine(id, pathText(step, sidePathOf(step))) : [],
          text: texts.join(", "),
        };
        path = isSplit ? pathText(step, splitOf(step).main) : null;

        return one;
      });
    const finished = `${(people?.ends[line] ?? 0).toLocaleString("en-US")} finished`;

    return people === null
      ? outlined
      : [...outlined, { id: `${line}/end`, path, side: [], text: finished }];
  };

  return outlineLine(ROOT_LINE, null);
}
