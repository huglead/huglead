import type { TemplateVariable } from "@huglead/shared/constants";
import type { SequenceLeadsDto, SequenceStep } from "@huglead/shared/dtos";
import {
  entryOf,
  isSplitStep,
  pathText,
  sequenceStepDefinitions,
  sidePathOf,
  stepsOfLine,
  type SequenceField,
  type SequencePlace,
  type SequenceProblem,
} from "@huglead/shared/sequence";
import { knownShare } from "./message-style";

const FIRST_CARD = "New lead";

export function wordsBefore(
  steps: readonly SequenceStep[],
  { index, line }: SequencePlace,
): string {
  const before = stepsOfLine(steps, line)?.[index - 1];

  if (before !== undefined) {
    return sequenceStepDefinitions[before.type].name;
  }

  const split = entryOf(steps, line)?.step;
  return split !== undefined && isSplitStep(split)
    ? pathText(split, sidePathOf(split))
    : FIRST_CARD;
}

export function deletedText(name: string, count: number): string {
  return count > 1 ? `${name} and ${String(count - 1)} more deleted` : `${name} deleted`;
}

export function thingsToFix(count: number): string {
  return count === 1 ? "1 thing to fix" : `${String(count)} things to fix`;
}

export function gapHint(
  variable: TemplateVariable,
  { checkedLeads, knownFor, senderName }: SequenceLeadsDto,
): string | undefined {
  if (variable === "sender_name") {
    return senderName === null ? "Not set" : undefined;
  }

  const known = knownFor[variable];
  return known === checkedLeads ? undefined : `known for ${knownShare(known, checkedLeads)}`;
}

export function errorIn(problems: readonly SequenceProblem[], field: SequenceField): string | null {
  const texts = problems.filter((problem) => problem.field === field).map(({ text }) => text);
  return texts.length === 0 ? null : texts.join("\n");
}
