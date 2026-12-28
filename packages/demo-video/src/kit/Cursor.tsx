import { Img } from "remotion";
import { useCameraZoom } from "./Camera";
import { cursorAt, type CursorStops } from "./math/cursor";
import { useSeconds } from "./useSeconds";

const ARROW = new URL("./cursor.svg", import.meta.url).href;
const TIP = 0.13;

interface CursorProps {
  opacity?: number;
  size?: number;
  stops: CursorStops;
}

export function Cursor({ opacity = 1, size = 96, stops }: Readonly<CursorProps>) {
  const seconds = useSeconds();
  const shown = size / useCameraZoom();
  const { press, rotation, x, y } = cursorAt(stops, seconds);
  const tip = shown * TIP;

  return (
    <Img
      alt=""
      className="pointer-events-none absolute top-0 left-0 max-w-none"
      src={ARROW}
      style={{
        filter: `drop-shadow(0 ${shown * 0.06}px ${shown * 0.07}px rgb(0 0 0 / 0.25))`,
        height: shown,
        opacity,
        transform: `translate(${x - tip}px, ${y - tip}px) rotate(${rotation}deg) scale(${1 - 0.14 * press})`,
        transformOrigin: `${tip}px ${tip}px`,
        width: shown,
      }}
    />
  );
}
