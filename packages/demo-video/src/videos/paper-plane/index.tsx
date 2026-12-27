import { useLayoutEffect, useMemo } from "react";
import { AbsoluteFill } from "remotion";
import { Vector3 } from "three";
import { leads } from "../../fixtures";
import type { CameraShots } from "../../kit/math/camera";
import { loopWave } from "../../kit/math/loop";
import { checkedHold, ease } from "../../kit/math/motion";
import { useCardTexture } from "../../kit/useCardTexture";
import { useDuration, useSeconds } from "../../kit/useSeconds";
import type { DemoVideo } from "../../video";
import { Highlighter, PaperCursor } from "./Actors";
import {
  cursorAt3D,
  letterMatrix,
  letterWarp,
  penAt,
  writtenTo,
  type Layout,
} from "./choreography";
import { LINES, textures } from "./faces";
import { inkBounds, Letter, Post, Slips } from "./Papers";
import { SHEET } from "./plane";
import { POST } from "./slips";
import { Stage } from "./Stage";
import { paintGobo, paintGrain, type SunUniforms } from "./sunlight";
import { DURATION, flight, folds, letter, pen } from "./timeline";

const [draft] = leads.rachel.details.messages;
checkedHold(draft?.text ?? "", folds.bottomCorner.at - pen.write);

const SHOTS: CameraShots = [
  { at: 0, tilt: { x: 67 }, x: 0, y: 20, zoom: 1 },
  { at: 1.35, move: 0.75, tilt: { x: 66 }, x: -20, y: 96, zoom: 1.14 },
  { at: 2.55, move: 0.85, tilt: { x: 67 }, x: 95, y: 50, zoom: 1.03 },
  { at: 3.6, easing: ease.travel, move: 3.3, tilt: { x: 67 }, x: 95, y: 66, zoom: 1.1 },
  { at: 7.3, move: 1.9, tilt: { x: 51, y: -8 }, x: 120, y: 40, zoom: 1.08 },
  { at: 10.3, move: 1.1, tilt: { x: 45, y: -14 }, x: 110, y: 30, zoom: 1.14 },
  { at: 12.3, move: 0.7, tilt: { x: 50, y: -8 }, x: 130, y: 60, zoom: 0.9 },
  { at: 12.98, move: 0.85, tilt: { x: 52, y: -5 }, x: 330, y: 130, zoom: 0.86 },
  { at: 13.7, move: 1.8, tilt: { x: 67 }, x: 0, y: 20, zoom: 1 },
];

interface ActionProps {
  sun: SunUniforms;
}

function Action({ sun }: Readonly<ActionProps>) {
  const seconds = useSeconds();
  const postMark = useCardTexture("paper-plane", "postMark");
  const letterMark = useCardTexture("paper-plane", "letterMark");
  const words = useCardTexture("paper-plane", "letter");
  const layout = useMemo<Layout>(() => {
    const onPost = inkBounds(postMark);
    const onLetter = inkBounds(letterMark);
    const y = POST.y + ((onPost.top + onPost.bottom) / 2 - 0.5) * POST.height;
    const left = POST.x + (onPost.left - 0.5) * POST.width;
    return {
      letter: {
        x: left - (onLetter.left - 0.5) * SHEET.width,
        y: y - ((onLetter.top + onLetter.bottom) / 2 - 0.5) * SHEET.height,
      },
      lines: Array.from({ length: LINES.count }, (_, index) => {
        const top = LINES.first + (index - 0.5) * LINES.pitch;
        const { left, right } = inkBounds(words, {
          from: top / SHEET.height,
          to: (top + LINES.pitch) / SHEET.height,
        });
        return { left, right: right + 0.02 };
      }),
      mark: {
        from: { x: left + 8, y },
        to: { x: POST.x + (onPost.right - 0.5) * POST.width - 8, y },
      },
    };
  }, [letterMark, postMark, words]);
  const matrix = letterMatrix(seconds, layout);
  const warp = useMemo(() => letterWarp(seconds), [seconds]);

  return (
    <>
      <Slips sun={sun} />
      <Post sun={sun} />
      <Letter
        matrix={matrix}
        sun={sun}
        visible={seconds > letter.at && seconds < flight.gone}
        warp={warp}
        written={writtenTo(seconds, layout.lines)}
      />
      <Highlighter pose={penAt(seconds, layout)} sun={sun} />
      <PaperCursor pose={cursorAt3D(seconds, layout)} sun={sun} />
    </>
  );
}

function PaperPlane() {
  const seconds = useSeconds();
  const duration = useDuration();
  const sun = useMemo<SunUniforms>(
    () => ({
      uGobo: { value: paintGobo() },
      uGrain: { value: paintGrain() },
      uSway: { value: new Vector3() },
    }),
    [],
  );

  useLayoutEffect(() => {
    sun.uSway.value.set(
      0.006 * loopWave(seconds, duration, { cycles: 4 }),
      0.005 * loopWave(seconds, duration, { cycles: 3, phase: 0.3 }),
      0.007 * loopWave(seconds, duration, { cycles: 5, phase: 0.6 }),
    );
  }, [duration, seconds, sun]);

  return (
    <AbsoluteFill className="bg-[#e8dccb]">
      <Stage shots={SHOTS} sun={sun}>
        <Action sun={sun} />
      </Stage>
      <AbsoluteFill className="bg-radial-[70%_75%_at_52%_40%] from-transparent from-60% to-[#4a2c10]/12" />
    </AbsoluteFill>
  );
}

const video: DemoVideo = {
  component: PaperPlane,
  durationInSeconds: DURATION,
  fps: 60,
  id: "paper-plane",
  motionBlur: {
    ranges: [
      [pen.enter + 0.02, pen.land - 0.1],
      [flight.throwAt + 0.05, flight.throwAt + 0.6],
      [13.7, 14.5],
    ],
    samples: 4,
  },
  posterAt: 0,
  textures,
};

export default video;
