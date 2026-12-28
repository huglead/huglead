import { Img } from "remotion";
import { cursorAt } from "../../kit/math/cursor";
import { useSeconds } from "../../kit/useSeconds";
import { cameraPose, carryAt, useFormat } from "./format";

const ARROW = new URL("./pointer.svg", import.meta.url).href;
const RATIO = 32 / 40;
const TIP = { x: 5 / 32, y: 4 / 40 } as const;
const LEAN = 0.14;

export function Pointer() {
  const seconds = useSeconds();
  const format = useFormat();
  const { zoom } = cameraPose(format, seconds);
  const { press, rotation, x, y } = cursorAt(format.stops, seconds);
  const height = format.pointer / zoom;
  const width = height * RATIO;
  const tip = { x: width * TIP.x, y: height * TIP.y };

  return (
    <Img
      alt=""
      className="pointer-events-none absolute top-0 left-0 max-w-none"
      src={ARROW}
      style={{
        filter: `drop-shadow(0 ${height * 0.05}px ${height * 0.07}px rgb(14 28 51 / 0.3))`,
        height,
        transform: [
          `translate(${x + carryAt(format, seconds) - tip.x}px, ${y - tip.y}px)`,
          `rotate(${rotation * LEAN}deg)`,
          `scale(${1 - 0.1 * press})`,
        ].join(" "),
        transformOrigin: `${tip.x}px ${tip.y}px`,
        width,
      }}
    />
  );
}
