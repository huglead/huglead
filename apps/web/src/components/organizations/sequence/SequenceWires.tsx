import { wirePath, type PlacedWire } from "../../../lib/sequence-layout";

interface SequenceWiresProps {
  wires: readonly PlacedWire[];
}

const END_RADIUS = 3;

export function SequenceWires({ wires }: Readonly<SequenceWiresProps>) {
  return (
    <svg className="pointer-events-none absolute size-px overflow-visible">
      {wires.map((wire) => (
        <g key={wire.id}>
          <path
            className="fill-none stroke-canvas-line stroke-[1.5]"
            d={wirePath(wire)}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {wire.isEnd ? (
            <circle className="fill-canvas-line" cx={wire.x} cy={wire.bottom} r={END_RADIUS} />
          ) : null}
        </g>
      ))}
    </svg>
  );
}
