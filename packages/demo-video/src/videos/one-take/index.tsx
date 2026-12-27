import { globalReact } from "./global-react";

import type { DemoVideo } from "../../video";
import { Found } from "./Found";
import { Lead } from "./Lead";
import { Person } from "./Person";
import { Pointer } from "./Pointer";
import { Stage } from "./Stage";
import { DURATION } from "./timeline";

function OneTake() {
  return (
    <Stage>
      <Found />
      <Person />
      <Lead />
      <Pointer />
    </Stage>
  );
}

const video: DemoVideo = {
  component: globalReact.memo(OneTake),
  durationInSeconds: DURATION,
  id: "one-take",
  motionBlur: {
    ranges: [
      [2.75, 3.5],
      [5.1, 5.95],
      [8.4, 9.45],
      [11.05, 11.65],
    ],
    samples: 16,
  },
  posterAt: 0,
};

export default video;
