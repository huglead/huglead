import { aiScoreLabel, aiScoreLevel } from "../../lib/ai-score";
import { LeadFlames } from "./LeadFlames";

interface AiScoreProps {
  score: number;
}

export function AiScore({ score }: Readonly<AiScoreProps>) {
  const level = aiScoreLevel(score);

  return (
    <span aria-label={aiScoreLabel(level)} className="flex" role="img">
      <LeadFlames level={level} />
    </span>
  );
}
