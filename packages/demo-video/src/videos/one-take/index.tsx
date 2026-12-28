import { globalReact } from "./global-react";

import type { DemoVideo, MotionBlur } from "../../video";
import { desktop } from "./desktop";
import { FormatProvider, type Format } from "./format";
import { Found } from "./Found";
import { Lead } from "./Lead";
import { Person } from "./Person";
import { phone } from "./phone";
import { FoundProvider } from "./Photos";
import { Pointer } from "./Pointer";
import { Stage } from "./Stage";
import { DURATION } from "./timeline";

const BLURRED: MotionBlur["ranges"] = [
  [2.75, 3.5],
  [5.1, 5.95],
  [8.4, 9.45],
  [11.05, 11.65],
];
const SAMPLES = 16;

function OneTake({ format }: Readonly<{ format: Format }>) {
  return (
    <FormatProvider value={format}>
      <Stage>
        <FoundProvider>
          <Found />
          <Person />
        </FoundProvider>
        <Lead />
        <Pointer />
      </Stage>
    </FormatProvider>
  );
}

const video: DemoVideo = {
  component: globalReact.memo(() => <OneTake format={desktop} />),
  durationInSeconds: DURATION,
  id: "one-take",
  motionBlur: { ranges: BLURRED, samples: SAMPLES },
  posterAt: 0,
};

/** The same film for a phone, where the picture is about 350 px wide: closer, upright, half the frames. */
export const oneTakePhone: DemoVideo = {
  ...video,
  ...phone.frame,
  component: globalReact.memo(() => <OneTake format={phone} />),
  fps: 30,
  id: "one-take-phone",
  motionBlur: { ranges: [[2.3, 2.75], ...BLURRED, [15.6, 17.5]], samples: SAMPLES },
};

export default video;
