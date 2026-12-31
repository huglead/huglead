import { sequenceStepDefinitions, waitText } from "@huglead/shared/sequence";
import type { PlacedStep } from "../../../lib/sequence-layout";
import { CardFace, SequenceCard } from "./SequenceCard";
import { StepCount } from "./StepCount";
import { StepTile } from "./StepTile";

interface StepCardProps extends PlacedStep {
  count: number | null;
  isHeld: boolean;
}

export function StepCard({
  count,
  entry: { hasWait, step },
  height,
  isHeld,
  x,
  y,
}: Readonly<StepCardProps>) {
  return (
    <SequenceCard height={height} x={x} y={y}>
      <CardFace
        name={sequenceStepDefinitions[step.type].name}
        tile={<StepTile isHeld={isHeld} type={step.type} />}
        timing={hasWait ? waitText(step.wait) : null}
      />
      {count === null ? null : <StepCount count={count} />}
    </SequenceCard>
  );
}
