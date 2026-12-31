import { wirePath, type PlacedWire } from "../../../lib/sequence-layout";

interface SequenceWiresProps {
  wires: readonly PlacedWire[];
}

const END_RADIUS = 3;

export function SequenceWires({ wires }: Readonly<SequenceWiresProps>) {
  return (
    <svg className="pointer-events-none absolute size-px overflow-visible">
      {wires.map((wire) => {
        const path = wirePath(wire);

        return (
          <g key={wire.id}>
            <path
              className="fill-none stroke-canvas-line stroke-[1.5] wire-glide"
              d={path}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ d: `path("${path}")` }}
            />
            {wire.isEnd ? (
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
