import { cn } from "@huglead/ui";
import { wirePath, type PlacedWire } from "../../../lib/sequence-layout";
import type { SequenceWay } from "../../../lib/sequence-way";

interface SequenceWiresProps {
  hasArrows: boolean;
  way: SequenceWay | null;
  wires: readonly PlacedWire[];
}

const END_RADIUS = 3;

const LINE = cn("fill-none stroke-[1.5] wire-glide");

function lineColor(way: SequenceWay | null, id: string): string {
  if (way?.wires.has(id) === true) {
    return cn("stroke-accent");
  }

  return cn("stroke-canvas-line", way === null ? "" : "opacity-45");
}

function arrowPath({ bottom, x }: PlacedWire): string {
  return `M${x - 4} ${bottom - 5}L${x} ${bottom - 1}L${x + 4} ${bottom - 5}`;
}

export function SequenceWires({ hasArrows, way, wires }: Readonly<SequenceWiresProps>) {
  return (
    <svg className="pointer-events-none absolute size-px overflow-visible">
      {wires.map((wire) => {
        const lines = hasArrows ? [wirePath(wire), arrowPath(wire)] : [wirePath(wire)];

        return (
          <g key={wire.id}>
            {lines.map((path, index) => (
              <path
                className={cn(LINE, lineColor(way, wire.id))}
                d={path}
                key={index === 0 ? "line" : "arrow"}
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ d: `path("${path}")` }}
              />
            ))}
            {wire.isEnd && !hasArrows ? (
              <circle
                className="fill-canvas-line canvas-glide"
                r={END_RADIUS}
                style={{ translate: `${wire.x}px ${wire.bottom}px` }}
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
