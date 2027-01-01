import { sequenceStepDefinitions, waitText } from "@huglead/shared/sequence";
import type { PlacedStep } from "../../../lib/sequence-layout";
import { CardFace, SequenceCard } from "./SequenceCard";
import { StepTile } from "./StepTile";

export function StepCard({ entry: { hasWait, step }, height, x, y }: Readonly<PlacedStep>) {
  return (
    <SequenceCard height={height} x={x} y={y}>
      <CardFace
        name={sequenceStepDefinitions[step.type].name}
        tile={<StepTile type={step.type} />}
        timing={hasWait ? waitText(step.wait) : null}
      />
    </SequenceCard>
  );
}
