import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { VideoConfig } from "remotion";
import sharp, { type OverlayOptions } from "sharp";
import {
  DEFAULT_CONCURRENCY,
  outDir,
  videoProps,
  withPipeline,
  type Pipeline,
} from "./pipeline.ts";

const COLUMNS = 4;
const CELL_WIDTH = 480;
const LABEL_HEIGHT = 24;
const GAP = 8;
const PHONE_WIDTH = 360;
const VISIBLE_SHARE = 0.64;
const SEAM_FACTOR = 3;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    at: { type: "string" },
    concurrency: { default: String(DEFAULT_CONCURRENCY), type: "string" },
    count: { default: "20", type: "string" },
  },
});
const [id] = positionals;

if (id === undefined) {
  throw new Error("usage: bun run stills <id | all> [--count 20] [--at 1.5,3]");
}

interface Cell {
  image: Buffer;
  label: string;
}

async function sheet(cells: readonly Cell[], width: number, height: number, columns: number) {
  const stepX = width + GAP;
  const stepY = height + LABEL_HEIGHT + GAP;
  const layers = await Promise.all(
    cells.map(async ({ image, label }, index): Promise<OverlayOptions[]> => {
      const left = GAP + (index % columns) * stepX;
      const top = GAP + Math.floor(index / columns) * stepY;
      const text = { dpi: 96, rgba: true, text: `<span foreground="white">${label}</span>` };
      return [
        { input: { text }, left, top },
        { input: await sharp(image).resize({ width }).toBuffer(), left, top: top + LABEL_HEIGHT },
      ];
    }),
  );

  return sharp({
    create: {
      background: "#1c2230",
      channels: 3,
      height: GAP + Math.ceil(cells.length / columns) * stepY,
      width: GAP + Math.min(columns, cells.length) * stepX,
    },
  }).composite(layers.flat());
}

async function difference(from: Buffer, to: Buffer): Promise<number> {
  const [a, b] = await Promise.all(
    [from, to].map(async (image) => sharp(image).resize({ width: 320 }).raw().toBuffer()),
  );

  if (a === undefined || b === undefined) {
    throw new Error("a frame is missing");
  }

  return a.reduce((sum, value, index) => sum + Math.abs(value - (b[index] ?? 0)), 0) / a.length;
}

async function saveReview(pipeline: Pipeline, composition: VideoConfig): Promise<void> {
  const { durationInFrames, fps, height, width } = composition;
  const directory = outDir(composition.id);
  const last = durationInFrames - 1;
  const count = Math.min(Number(values.count), durationInFrames);
  const sampled = Array.from({ length: count }, (_, index) =>
    Math.round((index * durationInFrames) / count),
  );
  const wanted = [...new Set([...sampled, 0, 1, last - 1, last])].toSorted((a, b) => a - b);
  const images = new Map<number, Buffer>();
  const read = (frame: number): Buffer => {
    const image = images.get(frame);

    if (image === undefined) {
      throw new Error(`${composition.id}: frame ${frame} was not rendered.`);
    }

    return image;
  };

  await pipeline.frames(composition, Number(values.concurrency), {
    frames: wanted,
    onFrameBuffer: (buffer, frame) => {
      images.set(frame, buffer);
    },
  });
  await mkdir(directory, { recursive: true });

  const cells = sampled.map((frame) => ({
    image: read(frame),
    label: `${(frame / fps).toFixed(2)} s`,
  }));
  const cellHeight = Math.round((CELL_WIDTH * height) / width);
  const contact = await sheet(cells, CELL_WIDTH, cellHeight, COLUMNS);
  await contact.jpeg({ quality: 88 }).toFile(join(directory, "contact-sheet.jpg"));

  const poster = await pipeline.still(composition, videoProps(composition).posterAt);
  const visible = { height: Math.round(height * VISIBLE_SHARE), left: 0, top: 0, width };
  const phoneCells = [
    { image: poster, label: "poster" },
    { image: await sharp(poster).extract(visible).toBuffer(), label: "poster, top 64%" },
    ...cells.filter((_, index) => index % 2 === 0),
  ];
  const phoneHeight = Math.round((PHONE_WIDTH * height) / width);
  const phone = await sheet(phoneCells, PHONE_WIDTH, phoneHeight, COLUMNS);
  await phone.png().toFile(join(directory, "phone-sheet.png"));

  const seam = await difference(read(last), read(0));
  const usual = Math.max(
    await difference(read(0), read(1)),
    await difference(read(last - 1), read(last)),
  );
  const verdict = seam <= usual * SEAM_FACTOR + 0.05 ? "seamless" : "VISIBLE JUMP";
  console.log(
    `loop    ${verdict}: last to first ${seam.toFixed(3)}, neighbours ${usual.toFixed(3)}`,
  );

  for (const seconds of values.at?.split(",").map(Number) ?? []) {
    const file = join(directory, `still-${seconds.toFixed(2)}s.png`);
    await writeFile(file, await pipeline.still(composition, seconds));
    console.log(`still   ${file}`);
  }

  console.log(`saved   ${directory}`);
}

await withPipeline(id, false, async (pipeline) => {
  for (const composition of pipeline.compositions) {
    await saveReview(pipeline, composition);
  }
});
