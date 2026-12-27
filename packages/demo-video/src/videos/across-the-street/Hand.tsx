import { Cursor } from "../../kit/Cursor";
import { cursorAt, type CursorStops } from "../../kit/math/cursor";
import { beat, ease, lerp, progress } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import { COPY_POINT, handAt } from "./reply";
import { time } from "./timeline";

const SIZE = 128;
const TRAVEL = 1.05;
const ENTER = time.copy - beat.settle - TRAVEL;
const LEAVE = time.drop + 0.35;
const OUTSIDE = { x: 1330, y: 1180 };

const visit: CursorStops = [
  { at: 0, ...OUTSIDE },
  { at: time.copy - beat.settle, press: true, travel: TRAVEL, ...COPY_POINT },
];
const REST: CursorStops = [{ at: 0, x: 0, y: 0 }];

/** You: the only one who copies and carries. */
export function Hand() {
  const seconds = useSeconds();
  const leave = progress(seconds, { at: LEAVE, duration: 0.6, easing: ease.exit });

  if (seconds < ENTER || leave === 1) {
    return null;
  }

  if (seconds < time.copy + 0.1) {
    return <Cursor size={SIZE} stops={visit} />;
  }

  const held = handAt(seconds);
  const travelled = cursorAt(visit, time.copy + beat.press);
  const grab = progress(seconds, { at: time.copy + 0.1, duration: 0.3 });
  const x = lerp(travelled.x, held.x, grab) + leave * 260;
  const y = lerp(travelled.y, held.y, grab) + leave * 620;

  return (
    <div className="absolute top-0 left-0" style={{ transform: `translate(${x}px, ${y}px)` }}>
      <Cursor size={SIZE} stops={REST} />
    </div>
  );
}
