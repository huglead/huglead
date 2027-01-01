import type { LeadInSequenceDto, SequencePeopleDto } from "@huglead/shared/dtos";
import { wireIdOf, type PlacedWire, type SequenceLayout } from "./sequence-layout";

/** The way of a lead through the tree: what they came past, by its id. */
export interface SequenceWay {
  steps: ReadonlySet<string>;
  wires: ReadonlySet<string>;
}

type Tree = Pick<SequenceLayout, "steps" | "wires">;

export function wayOf(
  { steps, wires }: Tree,
  { endLine, way }: Pick<LeadInSequenceDto, "endLine" | "way">,
): SequenceWay {
  const reached = steps.filter(({ entry }) => way.includes(entry.step.id));
  const end = wires.filter(({ isEnd, line }) => isEnd && line === endLine);

  return {
    steps: new Set(reached.map(({ entry }) => entry.step.id)),
    wires: new Set([...reached.map(({ entry }) => wireIdOf(entry)), ...end.map(({ id }) => id)]),
  };
}

/** The lines that somebody came along since the counts from before. */
export function wiresMovedOn(
  { steps, wires }: Tree,
  before: SequencePeopleDto,
  after: SequencePeopleDto,
): PlacedWire[] {
  const stepIds = new Map(steps.map(({ entry }) => [wireIdOf(entry), entry.step.id]));
  const countAt = ({ ends, steps: counts }: SequencePeopleDto, { id, line }: PlacedWire) => {
    const stepId = stepIds.get(id);
    return (stepId === undefined ? ends[line] : counts[stepId]) ?? 0;
  };

  return wires.filter((wire) => countAt(after, wire) > countAt(before, wire));
}
