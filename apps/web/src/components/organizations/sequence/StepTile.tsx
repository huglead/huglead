import type { SequenceStepType } from "@huglead/shared/dtos";
import { sequenceStepDefinitions } from "@huglead/shared/sequence";
import { CardTile, type CardTileSize } from "./CardTile";
import { stepIcons, stepTileColors } from "./step-looks";

interface StepTileProps {
  size?: CardTileSize;
  type: SequenceStepType;
}

export function StepTile({ size, type }: Readonly<StepTileProps>) {
  const Icon = stepIcons[type];

  return (
    <CardTile className={stepTileColors[sequenceStepDefinitions[type].kind]} size={size}>
      <Icon aria-hidden="true" />
    </CardTile>
  );
}
