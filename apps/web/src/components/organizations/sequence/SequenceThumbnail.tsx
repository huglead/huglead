import type { SequenceStep } from "@huglead/shared/dtos";
import { sequenceStepDefinitions, type SequenceStepKind } from "@huglead/shared/sequence";
import { cn } from "@huglead/ui";
import { sequenceThumbnail, TILE_SIZE } from "../../../lib/sequence-thumbnail";
import { stepIcons } from "./step-looks";

interface SequenceThumbnailProps {
  steps: readonly SequenceStep[];
}

const ICON_SIZE = 14;
const ICON_INSET = (TILE_SIZE - ICON_SIZE) / 2;
const TILE_RADIUS = 7;

const TILE_COLORS: Readonly<Record<SequenceStepKind, string>> = {
  send: cn("fill-accent-fill text-accent-fg"),
  tidy: cn("fill-bg-chip text-fg-soft"),
  touch: cn("fill-accent-tint text-accent-ink"),
};

export function SequenceThumbnail({ steps }: Readonly<SequenceThumbnailProps>) {
  const { height, path, tiles, width } = sequenceThumbnail(steps);

  return (
    <svg
      aria-hidden="true"
      className="h-auto max-w-full overflow-visible"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
    >
      <path className="fill-none stroke-canvas-line stroke-[1.5]" d={path} />
      {tiles.map(({ id, type, x, y }) => {
        const Icon = stepIcons[type];

        return (
          <g className={TILE_COLORS[sequenceStepDefinitions[type].kind]} key={id}>
            <rect height={TILE_SIZE} rx={TILE_RADIUS} width={TILE_SIZE} x={x} y={y} />
            <Icon height={ICON_SIZE} width={ICON_SIZE} x={x + ICON_INSET} y={y + ICON_INSET} />
          </g>
        );
      })}
    </svg>
  );
}
