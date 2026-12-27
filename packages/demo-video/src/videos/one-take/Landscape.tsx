import { useLayoutEffect, useRef, useState } from "react";
import { useDelayRender } from "remotion";
import { useSeconds } from "../../kit/useSeconds";
import { sunAt, toneAt } from "./daylight";
import { cameraPose, DURATION, FRAME, type CameraPose } from "./timeline";
import { Valley, type Uniform, type ValleyPictures } from "./valley";

const PICTURES: Record<keyof ValleyPictures, string> = {
  farTone: new URL("assets/ridge-far.webp", import.meta.url).href,
  lines: new URL("assets/ridge-lines.png", import.meta.url).href,
  middleTone: new URL("assets/ridge-middle.webp", import.meta.url).href,
  nearTone: new URL("assets/ridge-near.webp", import.meta.url).href,
};

const REST: CameraPose = { x: 0, y: 30, zoom: 2.2 };
const SKYLINE = 770;

interface RidgePlace {
  scale: number;
  swell: number;
  travel: number;
  x: number;
  y: number;
}

const ridges = {
  farPlace: { scale: 1.3, swell: 0.12, travel: 0.24, x: 1400, y: 800 },
  middlePlace: { scale: 1.62, swell: 0.24, travel: 0.52, x: 1845, y: 735 },
  nearPlace: { scale: 1.95, swell: 0.42, travel: 1.05, x: 2010, y: 698 },
} satisfies Record<string, RidgePlace>;

function placeOf(
  { scale, swell, travel, x, y }: RidgePlace,
  camera: CameraPose,
): readonly number[] {
  const near = camera.zoom / REST.zoom;
  const size = scale * near ** swell;
  const softness = 1 + 2.6 * Math.max(0, near - 1.1);

  return [
    x + (camera.x * travel) / scale,
    y + ((camera.y - REST.y) * travel) / scale,
    size,
    softness,
  ];
}

function uniformsAt(seconds: number): Record<string, Uniform> {
  const camera = cameraPose(seconds);
  const { power, warmth, x, y } = sunAt(seconds);
  const sink = camera.y - REST.y;

  return {
    ...Object.fromEntries(
      Object.entries(ridges).map(([name, ridge]) => [name, placeOf(ridge, camera)]),
    ),
    frame: [FRAME.width, FRAME.height],
    glow: toneAt(seconds, "glow"),
    high: toneAt(seconds, "high"),
    horizon: toneAt(seconds, "horizon"),
    lit: toneAt(seconds, "lit"),
    low: toneAt(seconds, "low"),
    mist: toneAt(seconds, "mist"),
    shadow: toneAt(seconds, "shadow"),
    skyline: SKYLINE - sink * 0.3,
    sun: [x - camera.x * 0.1, y - sink * 0.2, power],
    turn: seconds / DURATION,
    warmth,
    zenith: toneAt(seconds, "zenith"),
  };
}

async function loadPicture(source: string): Promise<ImageBitmap> {
  const response = await fetch(source);
  return createImageBitmap(await response.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
}

async function loadPictures(): Promise<ValleyPictures> {
  const [farTone, lines, middleTone, nearTone] = await Promise.all([
    loadPicture(PICTURES.farTone),
    loadPicture(PICTURES.lines),
    loadPicture(PICTURES.middleTone),
    loadPicture(PICTURES.nearTone),
  ]);
  return { farTone, lines, middleTone, nearTone };
}

export function Landscape() {
  const seconds = useSeconds();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [valley, setValley] = useState<Valley | null>(null);
  const { cancelRender, continueRender, delayRender } = useDelayRender();

  useLayoutEffect(() => {
    const handle = delayRender("Loading the valley");
    const target = canvas.current;

    if (target === null) {
      return;
    }

    loadPictures()
      .then((pictures) => {
        setValley(new Valley(target, pictures));
        continueRender(handle);
      })
      .catch(cancelRender);

    return () => continueRender(handle);
  }, [cancelRender, continueRender, delayRender]);

  useLayoutEffect(() => {
    valley?.draw(uniformsAt(seconds));
  }, [seconds, valley]);

  return (
    <canvas className="absolute inset-0" height={FRAME.height} ref={canvas} width={FRAME.width} />
  );
}
