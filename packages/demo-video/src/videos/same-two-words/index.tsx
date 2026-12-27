import { AbsoluteFill } from "remotion";
import { Cursor } from "../../kit/Cursor";
import { ease, progress } from "../../kit/math/motion";
import { ThreeStage } from "../../kit/ThreeStage";
import { useSeconds } from "../../kit/useSeconds";
import type { DemoVideo } from "../../video";
import { Boards } from "./Boards";
import { Desk } from "./Desk";
import { textures } from "./Faces";
import { FixedWords } from "./FixedWords";
import { Lorry } from "./Lorry";
import { Measured } from "./measure";
import { Planet } from "./Planet";
import { Rig } from "./Rig";
import { VIDEO_ID } from "./stage";
import { CURSOR_STOPS, DRAG, DURATION, HITCH_AT, PASTE_AT, planetAt, SEND_AT } from "./timeline";
import { Turbines } from "./Turbines";

function floatAt(seconds: number): number {
  return (
    progress(seconds, { at: DRAG.at - 0.25, duration: 0.3 }) -
    progress(seconds, { at: PASTE_AT, duration: 0.2 }) +
    progress(seconds, { at: SEND_AT + 1.05, duration: 0.4 }) -
    progress(seconds, { at: HITCH_AT - 0.12, duration: 0.16, easing: ease.exit })
  );
}

function SameTwoWords() {
  const seconds = useSeconds();
  const breeze = seconds / DURATION;

  return (
    <AbsoluteFill className="overflow-clip bg-linear-to-b from-[#a8cbfa] via-[#d3e5ff] to-[#f1f6ff]">
      <AbsoluteFill>
        <ThreeStage reflections={0.42} shadowMapSize={4096}>
          <Rig />
          <Planet angle={planetAt(seconds)} breeze={breeze} />
          <Turbines breeze={breeze} seconds={seconds} />
          <Boards seconds={seconds} />
          <Desk seconds={seconds} />
          <Lorry seconds={seconds} />
        </ThreeStage>
      </AbsoluteFill>
      <Measured>{(width) => <FixedWords float={floatAt(seconds)} width={width} />}</Measured>
      <Cursor size={170} stops={CURSOR_STOPS} />
    </AbsoluteFill>
  );
}

const BLUR_SAMPLES = 5;

const video: DemoVideo = {
  component: SameTwoWords,
  durationInSeconds: DURATION,
  fps: 60,
  id: VIDEO_ID,
  motionBlur: {
    ranges: [
      [0, 2.15],
      [7.25, 8.2],
      [11.5, DURATION],
    ],
    samples: BLUR_SAMPLES,
  },
  posterAt: 0,
  textures,
};

export default video;
