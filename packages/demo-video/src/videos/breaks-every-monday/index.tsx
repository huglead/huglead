import { Fragment } from "react";
import { Backdrop } from "../../kit/Backdrop";
import { Cursor } from "../../kit/Cursor";
import { cursorAt } from "../../kit/math/cursor";
import { ThreeStage } from "../../kit/ThreeStage";
import { useSeconds } from "../../kit/useSeconds";
import type { DemoVideo } from "../../video";
import { Feed } from "./Feed";
import { FlipCard } from "./FlipCard";
import { Tag } from "./Tag";
import { ATLAS, TileAtlas } from "./TileAtlas";
import { acts, actSeconds, cardOf, CURSOR_STOPS, DURATION } from "./timeline";
import { World } from "./World";

const ID = "breaks-every-monday";

function BreaksEveryMonday() {
  const seconds = useSeconds();
  const { press } = cursorAt(CURSOR_STOPS, seconds);

  return (
    <Backdrop light={{ x: 0.35, y: 0.1 }}>
      <ThreeStage reflections={0.42} shadowMapSize={1024}>
        <World id={ID} seconds={seconds} />
      </ThreeStage>
      {acts.toReversed().map((act) => {
        const time = actSeconds(act, seconds);
        const state = cardOf(act, time);

        return state === null ? null : (
          <Fragment key={act.line.lead.details.id}>
            <Feed act={act} seconds={time} />
            <FlipCard press={press} state={state} />
            <Tag act={act} seconds={time} />
          </Fragment>
        );
      })}
      <Cursor size={130} stops={CURSOR_STOPS} />
    </Backdrop>
  );
}

const video: DemoVideo = {
  component: BreaksEveryMonday,
  durationInSeconds: DURATION,
  id: ID,
  motionBlur: {
    ranges: [
      [2.62, 3],
      [8, 8.65],
    ],
    samples: 8,
  },
  posterAt: 0,
  textures: { atlas: { component: TileAtlas, ...ATLAS } },
};

export default video;
