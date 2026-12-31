import { sequenceStepDefinitions, waitText } from "@huglead/shared/sequence";
import type { PlacedStep } from "../../../lib/sequence-layout";
import { SequenceCard } from "./SequenceCard";
import { stepIcons, stepTileColors } from "./step-looks";

export function StepCard({ entry: { hasWait, step }, height, x, y }: Readonly<PlacedStep>) {
  const { kind, name } = sequenceStepDefinitions[step.type];
  const Icon = stepIcons[step.type];

  return (
    <SequenceCard
      height={height}
      icon={<Icon />}
      iconClassName={stepTileColors[kind]}
      name={name}
      timing={hasWait ? waitText(step.wait) : null}
      x={x}
      y={y}
    />
  );
}
