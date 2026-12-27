import { random } from "remotion";
import { useSeconds } from "../../kit/useSeconds";
import { cameraAt, project } from "./timeline";

const FAR = -60;
const LIGHT_COLUMNS = 4;
const LIGHT_ROWS = 9;
const TOWN = Array.from({ length: 17 }, (_, index) => {
  const roll = (name: string) => random(`${name}-${index}`);
  return {
    id: index,
    lights: Array.from({ length: LIGHT_COLUMNS * LIGHT_ROWS }, (_light, light) => ({
      id: light,
      left: ((light % LIGHT_COLUMNS) + 0.5) / LIGHT_COLUMNS,
      top: 1.6 + Math.floor(light / LIGHT_COLUMNS) * 2.3,
    })).filter(({ id }) => random(`lit-${index}-${id}`) > 0.74),
    top: 1 + roll("top") * 10,
    width: 7 + roll("width") * 5,
    x: (index - 8) * 8 + roll("x") * 3,
  };
});

const CLOUDS = [
  { height: 3.4, opacity: 0.5, width: 46, x: -30, y: 21 },
  { height: 2.2, opacity: 0.4, width: 34, x: 26, y: 24.5 },
  { height: 2.6, opacity: 0.34, width: 40, x: 4, y: 28 },
] as const;

/** Far away and out of focus, so flat shapes are enough. */
export function Sky() {
  const camera = cameraAt(useSeconds());
  const { scale, x, y } = project({ x: 0, y: 0, z: FAR }, camera);

  return (
    <div className="absolute inset-0 overflow-clip bg-linear-to-b from-[#6b9de4] from-0% via-[#b9c9ee] via-35% to-[#ffc9a4] to-72%">
      <div
        className="absolute"
        style={{ filter: "blur(0.1px)", transform: `translate(${x}px, ${y}px) scale(${scale})` }}
      >
        {CLOUDS.map((cloud) => (
          <div
            className="absolute rounded-full bg-linear-to-r from-transparent via-[#ffe0cf] to-transparent"
            key={cloud.y}
            style={{
              filter: "blur(0.6px)",
              height: cloud.height,
              left: cloud.x - cloud.width / 2,
              opacity: cloud.opacity,
              top: -cloud.y,
              width: cloud.width,
            }}
          />
        ))}
        {TOWN.map(({ id, lights, top, width, x: left }) => (
          <div
            className="absolute h-20 bg-linear-to-b from-[#8a9fd6] to-[#b3b4d6]"
            key={id}
            style={{ left, top: -top, width }}
          >
            {lights.map((light) => (
              <span
                className="absolute bg-[#ffdca8]"
                key={light.id}
                style={{
                  height: 0.95,
                  left: light.left * width - 0.3,
                  opacity: 0.85,
                  top: light.top,
                  width: 0.6,
                }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
