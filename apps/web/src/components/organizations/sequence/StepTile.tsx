import type { SequenceStepType } from "@huglead/shared/dtos";
import { sequenceStepDefinitions } from "@huglead/shared/sequence";
import { cn } from "@huglead/ui";
import { CardTile, type CardTileSize } from "./CardTile";
import { stepIcons, stepTileColors } from "./step-looks";

interface StepTileProps {
  isHeld?: boolean;
  size?: CardTileSize;
  type: SequenceStepType;
}

export function StepTile({ isHeld = false, size, type }: Readonly<StepTileProps>) {
  const Icon = stepIcons[type];

  return (
    <CardTile
      className={cn(
        isHeld ? "bg-bg-chip text-fg-muted" : stepTileColors[sequenceStepDefinitions[type].kind],
      )}
      size={size}
    >
      <Icon aria-hidden="true" />
    </CardTile>
  );
}
