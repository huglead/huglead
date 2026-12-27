import { AbsoluteFill } from "remotion";
import { ease, lerp, progress } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import type { DemoVideo } from "../../video";
import { ID } from "./cast";
import { textures } from "./faces";
import { Hand } from "./Hand";
import { LaptopPage } from "./LaptopPage";
import { Sky } from "./Sky";
import { cameraAt, DURATION, time } from "./timeline";
import { Street, YourRoom } from "./World";

const STREET_BLUR = 2;

/** The lens focuses on the laptop while you read, and on the street the rest of the time. */
function streetBlur(seconds: number): number {
  const near = progress(seconds, { at: time.laptop + 0.1, duration: 0.9, easing: ease.travel });
  const far = progress(seconds, { at: time.copy + 0.4, duration: 0.8, easing: ease.travel });
  return STREET_BLUR * (near - far);
}

/** Soft upper and lower edges, as in a macro photo of a model. */
function Miniature() {
  const { z } = cameraAt(useSeconds());
  const amount = Math.min(1, Math.max(0, (z - 11) / 9));

  if (amount <= 0) {
    return null;
  }

  const mask = "linear-gradient(to bottom, black 0%, transparent 13%, transparent 74%, black 97%)";
  return (
    <AbsoluteFill
      style={{
        backdropFilter: `blur(${lerp(0, 5, amount)}px)`,
        maskImage: mask,
      }}
    />
  );
}

function AcrossTheStreet() {
  const blur = streetBlur(useSeconds());

  return (
    <AbsoluteFill className="overflow-clip bg-[#22386b] font-sans text-fg">
      <Sky />
      <AbsoluteFill>
        <Street />
      </AbsoluteFill>
      {blur > 0.05 ? <AbsoluteFill style={{ backdropFilter: `blur(${blur}px)` }} /> : null}
      <Miniature />
      <LaptopPage />
      <AbsoluteFill>
        <YourRoom />
      </AbsoluteFill>
      <Hand />
    </AbsoluteFill>
  );
}

const video: DemoVideo = {
  component: AcrossTheStreet,
  durationInSeconds: DURATION,
  fps: 60,
  id: ID,
  motionBlur: {
    ranges: [
      [7.4, 8.1],
      [11.35, 12.35],
    ],
    samples: 5,
  },
  posterAt: 0,
  textures,
};

export default video;
