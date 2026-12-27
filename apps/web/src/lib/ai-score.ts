import { aiScoreBands } from "@huglead/shared/constants";
import { type AiScoreLevel, AiScoreLevelSchema } from "@huglead/shared/dtos";
import { aiScoreLabels } from "./lead-labels";

export function aiScoreLevel(score: number): AiScoreLevel {
  return AiScoreLevelSchema.options.reduce((level, next) =>
    score >= Number(aiScoreBands[next].from) ? next : level,
  );
}

export function aiScoreLabel(level: AiScoreLevel): string {
  return `AI score ${level} of 3, ${aiScoreLabels[level].toLowerCase()}`;
}
