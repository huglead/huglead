import { Wordmark } from "@huglead/ui";
import { AbsoluteFill } from "remotion";
import { BEAM, FIELD, LANE_EDGE, RAIL, RIB } from "./timeline";

const TALL = { height: 2400, top: -600 } as const;
const FLOOR = { left: -800, width: 5200 } as const;

interface LaneProps {
  height: number;
  top: number;
  travel: number;
}

function Lane({ height, top, travel }: Readonly<LaneProps>) {
  return (
    <div
      className="absolute"
      style={{
        ...FLOOR,
        backgroundColor: "#dbe4f0",
        backgroundImage:
          "repeating-linear-gradient(90deg, rgb(255 255 255 / 0.75) 0 2px, rgb(28 60 122 / 0.035) 2px 22px, rgb(28 60 122 / 0.13) 36px, rgb(28 60 122 / 0.2) 38px, rgb(28 60 122 / 0.05) 40px)",
        backgroundPositionX: travel % RIB,
        height,
        top,
      }}
    />
  );
}

interface BeltsProps {
  back: number;
  front: number;
}

export function Belts({ back, front }: Readonly<BeltsProps>) {
  return (
    <>
      <Lane height={LANE_EDGE - TALL.top} top={TALL.top} travel={front} />
      <Lane height={1200} top={LANE_EDGE} travel={back} />
      <div
        className="absolute h-3"
        style={{
          ...FLOOR,
          backgroundImage: "linear-gradient(#ffffff, #b9c7dd)",
          boxShadow: "0 4px 8px rgb(20 40 80 / 0.25)",
          top: LANE_EDGE - 6,
        }}
      />
    </>
  );
}

interface RailProps {
  glow: number;
  left: number;
  lightSide: "left" | "right";
  width: number;
}

function Rail({ glow, left, lightSide, width }: Readonly<RailProps>) {
  const inward = lightSide === "right" ? 1 : -1;

  return (
    <div
      className="absolute"
      style={{
        ...TALL,
        backgroundImage: "linear-gradient(90deg, #24375a, #14233f 22%, #0e1c33 70%, #1b2d4d)",
        boxShadow: `0 0 0 1px rgb(8 18 36 / 0.7), ${-inward * 14}px 0 34px rgb(14 28 51 / 0.38), ${-inward * 4}px 0 8px rgb(14 28 51 / 0.35)`,
        left,
        width,
      }}
    >
      <div
        className="absolute inset-y-0 w-1.25 bg-[#8fb6ff]"
        style={{
          [lightSide]: 0,
          boxShadow: `0 0 ${12 + 14 * glow}px rgb(74 133 255 / 0.9), ${inward * (10 + 30 * glow)}px 0 ${36 + 70 * glow}px rgb(74 133 255 / ${0.4 + 0.35 * glow})`,
        }}
      />
    </div>
  );
}

function Beam({ glow }: Readonly<{ glow: number }>) {
  const left = FIELD.left - RAIL.left;

  return (
    <div
      className="absolute"
      style={{
        backgroundImage: "linear-gradient(#14233f 78%, #0e1c33)",
        boxShadow: "0 12px 30px rgb(14 28 51 / 0.35)",
        height: BEAM - TALL.top,
        left,
        top: TALL.top,
        width: FIELD.right + RAIL.right - left,
      }}
    >
      <div
        className="absolute inset-x-0 bottom-0 h-1.25 bg-[#8fb6ff]"
        style={{
          boxShadow: `0 0 ${12 + 14 * glow}px rgb(74 133 255 / 0.9), 0 ${8 + 24 * glow}px ${30 + 60 * glow}px rgb(74 133 255 / ${0.35 + 0.35 * glow})`,
        }}
      />
      <Wordmark className="absolute bottom-3.5 left-12 h-23 w-auto text-white" />
    </div>
  );
}

export function Scanner({ yes }: Readonly<{ yes: number }>) {
  return (
    <AbsoluteFill>
      <Rail glow={yes} left={FIELD.left - RAIL.left} lightSide="right" width={RAIL.left} />
      <Rail glow={yes} left={FIELD.right} lightSide="left" width={RAIL.right} />
      <Beam glow={yes} />
    </AbsoluteFill>
  );
}
