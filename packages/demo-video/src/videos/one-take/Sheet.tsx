import type { ReactNode } from "react";
import { lerp } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import { shadeAt, sunAt, toneAt } from "./daylight";
import { cameraPose, useFormat } from "./format";

export interface Rect {
  height: number;
  radius: number;
  width: number;
  x: number;
  y: number;
}

export function mix(from: Rect, to: Rect, amount: number): Rect {
  return {
    height: lerp(from.height, to.height, amount),
    radius: lerp(from.radius, to.radius, amount),
    width: lerp(from.width, to.width, amount),
    x: lerp(from.x, to.x, amount),
    y: lerp(from.y, to.y, amount),
  };
}

export interface SheetLight {
  /** Degrees the edge of the light is turned: 90 crosses from left to right, 180 from top to bottom. */
  angle?: number;
  /** How far the light has come across the sheet, from 0 to 1. */
  reach?: number;
  shade?: number;
}

function veil({ angle = 104, reach = 1, shade = 0 }: SheetLight, seconds: number): string[] {
  if (shade === 0) {
    return [];
  }

  const edge = lerp(-30, 130, reach);
  const cool = `rgb(214 225 244 / ${shade})`;
  const [red, green, blue] = toneAt(seconds, "glow").map((value) =>
    Math.round(lerp(255, value * 255, 0.42)),
  );
  const warm = `rgb(${red} ${green} ${blue} / ${shade * 0.55})`;

  return [
    `linear-gradient(${angle}deg, transparent ${edge - 26}%, ${warm} ${edge - 7}%, ${cool} ${edge + 16}%)`,
  ];
}

/** Chrome sizes boxes in whole pixels. A sheet drawn this much larger grows without visible steps. */
const FINE = 8;

/** Chrome moves level text in whole pixels, which shows in a slow zoom. This tilt is too small to see. */
export const TILT = "rotate(0.02deg)";

interface SheetProps {
  children: ReactNode;
  height: number;
  lift?: number;
  light?: SheetLight;
  opacity?: number;
  radius: number;
  scale?: number;
  width: number;
  x: number;
  y: number;
}

export function Sheet({
  children,
  height,
  lift = 1,
  light = {},
  opacity = 1,
  radius,
  scale = 1,
  width,
  x,
  y,
}: Readonly<SheetProps>) {
  const seconds = useSeconds();
  const format = useFormat();
  const camera = cameraPose(format, seconds);
  const sun = sunAt(format, seconds);
  const shadow = shadeAt(format, seconds);
  const size = camera.zoom * scale;
  const pixel = FINE / size;
  const left = format.frame.width / 2 + (x - camera.x) * camera.zoom;
  const from = ((sun.x - left) / (width * size)) * 100;
  const warmth = sun.warmth * sun.power;
  const near = `rgb(255 ${255 - 13 * warmth} ${255 - 34 * warmth})`;
  const away = `rgb(${249 - 14 * warmth} ${251 - 10 * warmth} 255)`;
  const cast = shadow.opacity * lerp(0.45, 1, lift);

  return (
    <div
      className="absolute top-0 left-0 origin-top-left overflow-clip bg-bg"
      style={{
        borderRadius: radius * FINE,
        boxShadow: [
          `0 0 0 ${pixel}px rgb(${shadow.color} / 0.12)`,
          `0 ${3 * pixel}px ${9 * pixel}px rgb(${shadow.color} / 0.12)`,
          `0 ${14 * pixel}px ${60 * pixel}px rgb(${shadow.color} / ${0.16 * lift})`,
          `${shadow.x * pixel}px ${shadow.y * pixel * lerp(0.6, 1, lift)}px ${shadow.blur * pixel}px ${-22 * pixel}px rgb(${shadow.color} / ${cast})`,
        ].join(", "),
        height: height * FINE,
        opacity,
        transform: `translate(${x}px, ${y}px) scale(${scale / FINE})`,
        visibility: opacity > 0 ? "visible" : "hidden",
        width: width * FINE,
      }}
    >
      <div
        className="absolute top-0 left-0 origin-top-left"
        style={{ height, transform: `scale(${FINE}) ${TILT}`, width }}
      >
        {children}
      </div>
      <div
        className="absolute inset-0 mix-blend-multiply"
        style={{
          background: [
            ...veil(light, seconds),
            `radial-gradient(130% 200% at ${from}% 0%, ${near} 0%, white 46%, ${away} 100%)`,
          ].join(", "),
        }}
      />
    </div>
  );
}
