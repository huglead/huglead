import { cn } from "@huglead/ui";
import { random } from "remotion";
import { ease, progress } from "../../kit/math/motion";
import { CARD } from "./card-layout";
import { CATCH_SECONDS, FEED, feedRise, type Act } from "./timeline";

const COLUMNS = [-1, 0, 1];
const ROWS = [-3, -2, -1, 0, 1, 2, 3];
const STEP = { x: 612, y: 296 };
const faces = [cn("bg-[#cfdcf5]"), cn("bg-[#f6d9c9]"), cn("bg-[#cdeadb]"), cn("bg-[#e4d8f4]")];
const bar = cn("rounded-full bg-[#dde4ef]");

interface FeedProps {
  act: Act;
  seconds: number;
}

export function Feed({ act, seconds }: Readonly<FeedProps>) {
  const caughtAt = act.findAt + CATCH_SECONDS;
  const passed = progress(seconds, { at: caughtAt - 0.04, duration: 0.5, easing: ease.exit });

  if (seconds < act.findAt || passed === 1) {
    return null;
  }

  return COLUMNS.flatMap((column) =>
    ROWS.filter((row) => column !== 0 || row !== 0).map((row) => {
      const seed = `${act.findAt}-${column}-${row}`;
      const pace = 1 + 0.12 * Math.abs(column);
      const y =
        CARD.y +
        row * STEP.y +
        (column === 0 ? 0 : 118 * column) +
        pace * feedRise(act, seconds) -
        1250 * passed;

      return (
        <div
          className="absolute flex flex-col justify-between rounded-[56px] bg-bg p-11"
          key={seed}
          style={{
            boxShadow: "0 0 0 2px rgb(28 60 122 / 0.08), 0 30px 70px -24px rgb(12 34 78 / 0.3)",
            height: CARD.height,
            left: CARD.x + column * STEP.x - CARD.width / 2,
            top: y - CARD.height / 2,
            transform: `scale(${FEED.scale})`,
            width: CARD.width,
          }}
        >
          <div className="flex items-center gap-7">
            <span className={cn("size-27 rounded-full", faces[Math.floor(random(seed) * 4)])} />
            <span className={cn(bar, "h-10")} style={{ width: 220 + 160 * random(`${seed}-n`) }} />
          </div>
          <div className="flex flex-col gap-12 pb-10">
            <span className={cn(bar, "h-16")} style={{ width: 760 + 340 * random(`${seed}-a`) }} />
            <span className={cn(bar, "h-16")} style={{ width: 380 + 460 * random(`${seed}-b`) }} />
          </div>
        </div>
      );
    }),
  );
}
