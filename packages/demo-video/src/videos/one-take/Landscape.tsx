import { useLayoutEffect, useRef, useState } from "react";
import { useDelayRender } from "remotion";
import { useSeconds } from "../../kit/useSeconds";
import { sunAt, toneAt } from "./daylight";
import { cameraPose, useFormat, type CameraPose, type Format, type RidgePlace } from "./format";
import { DURATION } from "./timeline";
import { Valley, type Uniform, type ValleyPictures } from "./valley";

const PICTURES: Record<keyof ValleyPictures, string> = {
  farTone: new URL("assets/ridge-far.webp", import.meta.url).href,
  lines: new URL("assets/ridge-lines.png", import.meta.url).href,
  middleTone: new URL("assets/ridge-middle.webp", import.meta.url).href,
  nearTone: new URL("assets/ridge-near.webp", import.meta.url).href,
};

const REST: CameraPose = { x: 0, y: 30, zoom: 2.2 };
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

function uniformsAt(format: Format, seconds: number): Record<string, Uniform> {
  const { frame, ridges, skyline } = format;
  const camera = cameraPose(format, seconds);
  const { power, warmth, x, y } = sunAt(format, seconds);
  const sink = camera.y - REST.y;

  return {
    ...Object.fromEntries(
      Object.entries(ridges).map(([name, ridge]) => [name, placeOf(ridge, camera)]),
    ),
    frame: [frame.width, frame.height],
    glow: toneAt(seconds, "glow"),
    high: toneAt(seconds, "high"),
    horizon: toneAt(seconds, "horizon"),
    lit: toneAt(seconds, "lit"),
    low: toneAt(seconds, "low"),
    mist: toneAt(seconds, "mist"),
    shadow: toneAt(seconds, "shadow"),
    skyline: skyline - sink * 0.3,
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
  const format = useFormat();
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
    valley?.draw(uniformsAt(format, seconds));
  }, [format, seconds, valley]);

  return (
    <canvas
      className="absolute inset-0"
      height={format.frame.height}
      ref={canvas}
      width={format.frame.width}
    />
  );
}
