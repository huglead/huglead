import { LogoTile } from "@web/components/LogoTile";
import { ease, lerp, progress } from "../../kit/math/motion";
import { ASK_START, CARD, TAG_SIZE, TAG_SLOT } from "./card-layout";
import {
  cardOf,
  CATCH_SECONDS,
  FEED,
  FLIP_SECONDS,
  MARK_SECONDS,
  type Act,
  type CardState,
} from "./timeline";

interface Place {
  x: number;
  y: number;
}

function arc(from: Place, to: Place, amount: number, bow: number): Place {
  const lift = 4 * amount * (1 - amount) * bow;
  return {
    x: lerp(from.x, to.x, amount) - (to.y - from.y) * lift,
    y: lerp(from.y, to.y, amount) + (to.x - from.x) * lift,
  };
}

function onCard({ scale, x, y }: CardState, place: Place): Place {
  return {
    x: CARD.x + x + (place.x - CARD.x) * scale,
    y: CARD.y + y + (place.y - CARD.y) * scale,
  };
}

const HOME: Place = { x: CARD.x - CARD.width / 2 - 2, y: CARD.y - CARD.height / 2 + 2 };
const ENTRY: Place = { x: -140, y: 60 };
const STRIKE: Place = { x: CARD.x + CARD.width / 2 + 40, y: CARD.y + 30 };
const FLY_SECONDS = 0.36;
const REACH_SECONDS = 0.34;
const MELT_SECONDS = 0.3;
const NIB = 30;

interface TagState extends Place {
  melted: number;
  nib: number;
  ring: number;
  size: number;
  tilt: number;
}

function tagAt(act: Act, seconds: number): TagState | null {
  const { findAt, flipAt, line, markAt } = act;
  const card = cardOf(act, seconds);
  const caughtAt = findAt + CATCH_SECONDS;
  const melted = progress(seconds, { at: flipAt + FLIP_SECONDS + 0.1, duration: MELT_SECONDS });

  if (card === null || melted === 1 || seconds < caughtAt - FLY_SECONDS) {
    return null;
  }

  const flown = progress(seconds, {
    at: caughtAt - FLY_SECONDS,
    duration: FLY_SECONDS,
    easing: ease.travel,
  });
  const reached = progress(seconds, {
    at: markAt - REACH_SECONDS,
    duration: REACH_SECONDS,
    easing: ease.travel,
  });
  const struck = progress(seconds, {
    at: markAt + MARK_SECONDS,
    duration: flipAt + 0.06 - markAt - MARK_SECONDS,
    easing: ease.travel,
  });
  const docked = progress(seconds, {
    at: flipAt + 0.06,
    duration: FLIP_SECONDS - 0.06,
    easing: ease.travel,
  });
  const pen: Place = {
    x: ASK_START.x + line.askWidth * card.marked,
    y: ASK_START.y + NIB + TAG_SIZE / 2 - 8,
  };
  const home = arc(ENTRY, onCard(card, HOME), flown, -0.12);
  const marking = arc(home, onCard(card, pen), reached, -0.18);
  const striking = arc(marking, STRIKE, struck, -0.5);
  const place = arc(striking, onCard(card, TAG_SLOT), docked, 0.12);
  const full = lerp(0.62, 1, (card.scale - FEED.scale) / (1 - FEED.scale));

  return {
    ...place,
    melted,
    nib: reached * (1 - struck),
    ring: progress(seconds, { at: caughtAt, duration: 0.5 }),
    size: lerp(TAG_SIZE * full, TAG_SLOT.size, docked),
    tilt:
      -24 * (1 - flown) +
      -10 * (1 - reached) * flown +
      12 * reached * (1 - struck) +
      40 * Math.sin(struck * Math.PI) * (1 - docked),
  };
}

interface TagProps {
  act: Act;
  seconds: number;
}

export function Tag({ act, seconds }: Readonly<TagProps>) {
  const state = tagAt(act, seconds);

  if (state === null) {
    return null;
  }

  const { melted, nib, ring, size, tilt, x, y } = state;

  return (
    <div
      className="absolute"
      style={{
        height: size,
        left: x - size / 2,
        opacity: 1 - melted,
        top: y - size / 2,
        transform: `rotate(${tilt}deg) scale(${1 - 0.12 * melted})`,
        width: size,
      }}
    >
      {ring > 0 && ring < 1 ? (
        <span
          className="absolute inset-0 rounded-[28%] border-accent"
          style={{ borderWidth: 14 * (1 - ring), opacity: 1 - ring, scale: 1 + 1.3 * ring }}
        />
      ) : null}
      <span
        className="absolute left-1/2 h-12 w-13 rounded-t-lg bg-[#ffd21f]"
        style={{
          clipPath: "polygon(18% 0, 82% 26%, 100% 100%, 0 100%)",
          top: -NIB * nib,
          translate: "-50% 0",
          visibility: nib > 0.02 ? "visible" : "hidden",
        }}
      />
      <LogoTile className="absolute inset-0 size-full shadow-[0_18px_36px_-10px_rgb(12_34_78/0.55),inset_0_3px_4px_rgb(255_255_255/0.35),inset_0_-5px_8px_rgb(0_0_0/0.18)]" />
    </div>
  );
}
