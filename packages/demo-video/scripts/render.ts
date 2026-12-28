import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import type { VideoConfig } from "remotion";
import sharp from "sharp";
import { PACKAGE_ROOT } from "../webpack-override.ts";
import { mp4SettingsFor, type Mp4Settings } from "./mp4-settings.ts";
import {
  DEFAULT_CONCURRENCY,
  outDir,
  secondsSince,
  videoProps,
  withPipeline,
  type Pipeline,
} from "./pipeline.ts";

const run = promisify(execFile);
const REMOTION = join(PACKAGE_ROOT, "node_modules/.bin/remotion");
const MEGABYTE = 1_000_000;
const WORST_CRF = 29;
const CRF_STEP = 3;
const WORTH_KEEPING = 0.8;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    concurrency: { default: String(DEFAULT_CONCURRENCY), type: "string" },
    from: { type: "string" },
    out: { type: "string" },
    to: { type: "string" },
  },
});
const [id] = positionals;

if (id === undefined) {
  throw new Error(
    "usage: bun run render <id | all> [--concurrency 4] [--from 2] [--to 3.5] [--out <folder>]",
  );
}

const isClip = values.from !== undefined || values.to !== undefined;

/**
 * From the JPEG frames' colours to those of video. `zscale` rounds correctly, where a plain `scale`
 * turns white slightly green, and it writes the matching colour tags into both the mp4 and the webm.
 */
const COLOR_FILTER = [
  "zscale=filter=bicubic",
  ...["matrixin=170m", "rangein=full", "primariesin=709", "transferin=709"],
  ...["matrix=709", "range=limited", "primaries=709", "transfer=709,format=yuv420p"],
].join(":");

async function encode(frames: string, fps: number, output: string, codec: string[]) {
  const input = ["-y", "-loglevel", "error", "-framerate", String(fps), "-i", frames];
  const color = ["-vf", COLOR_FILTER];
  await run(REMOTION, ["ffmpeg", ...input, ...color, ...codec, output], { cwd: PACKAGE_ROOT });
  return (await stat(output)).size;
}

async function encodeMp4(
  frames: string,
  fps: number,
  output: string,
  { crf: firstCrf, maxMegabytes, preset, x264 }: Mp4Settings,
): Promise<number> {
  const maxBytes = maxMegabytes * MEGABYTE;
  const params = x264.length === 0 ? [] : ["-x264-params", x264.join(":")];
  let bytes = Infinity;

  for (let crf = firstCrf; crf <= WORST_CRF && bytes > maxBytes; crf += CRF_STEP) {
    bytes = await encode(frames, fps, output, [
      ...["-c:v", "libx264", "-preset", preset, "-crf", String(crf), ...params],
      ...["-movflags", "+faststart"],
    ]);
  }

  if (bytes > maxBytes) {
    console.warn(`${output} is over ${maxMegabytes} MB even at the lowest quality.`);
  }

  return bytes;
}

async function encodeWebm(frames: string, fps: number, output: string, mp4Bytes: number) {
  const bytes = await encode(frames, fps, output, [
    ...["-c:v", "libaom-av1", "-crf", "32", "-b:v", "0", "-cpu-used", "6"],
    ...["-row-mt", "1", "-tiles", "2x2"],
  ]);

  if (bytes > mp4Bytes * WORTH_KEEPING) {
    await rm(output);
    return null;
  }

  return bytes;
}

function megabytes(bytes: number | null): string {
  return bytes === null ? "not kept, the mp4 is as small" : `${(bytes / MEGABYTE).toFixed(2)} MB`;
}

async function averaged(pictures: readonly Buffer[]): Promise<Buffer> {
  const raws = await Promise.all(
    pictures.map(async (picture) => sharp(picture).raw().toBuffer({ resolveWithObject: true })),
  );
  const [first] = raws;

  if (first === undefined) {
    throw new Error("a blurred frame has no pictures");
  }

  const sums = new Uint16Array(first.data.length);

  for (const { data } of raws) {
    for (let index = 0; index < sums.length; index += 1) {
      sums[index] = (sums[index] ?? 0) + (data[index] ?? 0);
    }
  }

  const { channels, height, width } = first.info;
  const mean = Uint8Array.from(sums, (sum) => Math.round(sum / raws.length));
  return sharp(mean, { raw: { channels, height, width } })
    .jpeg({ chromaSubsampling: "4:4:4", quality: 100 })
    .toBuffer();
}

interface FrameSpan {
  end: number;
  start: number;
}

function wantedSpan(composition: VideoConfig): FrameSpan {
  const { subframes } = videoProps(composition);
  const fps = composition.fps / subframes;
  const last = composition.durationInFrames / subframes;
  const start = Math.round(Number(values.from ?? 0) * fps);
  const end = values.to === undefined ? last : Math.min(last, Math.round(Number(values.to) * fps));

  if (!(start >= 0 && start < end)) {
    throw new Error(`${composition.id} lasts ${last / fps} s: no frames in that range.`);
  }

  return { end, start };
}

async function renderPictures(
  pipeline: Pipeline,
  composition: VideoConfig,
  directory: string,
  { end, start }: FrameSpan,
) {
  const { motionBlur, subframes } = videoProps(composition);
  const fps = composition.fps / subframes;
  const samplesOf = (frame: number): number =>
    motionBlur?.ranges.some(([from, to]) => frame / fps >= from && frame / fps < to)
      ? motionBlur.samples
      : 1;
  const wanted = Array.from({ length: end - start }, (_, index) => {
    const frame = start + index;
    return Array.from({ length: samplesOf(frame) }, (_, sample) => frame * subframes + sample);
  });
  const waiting = new Map<number, Buffer[]>();

  return pipeline.frames(composition, Number(values.concurrency), {
    frames: wanted.flat(),
    onFrameBuffer: async (picture, index) => {
      const frame = Math.floor(index / subframes);
      const pictures = [...(waiting.get(frame) ?? []), picture];
      waiting.set(frame, pictures);

      if (pictures.length < samplesOf(frame)) {
        return;
      }

      waiting.delete(frame);
      const file = join(directory, `${String(frame - start).padStart(5, "0")}.jpeg`);
      await writeFile(file, pictures.length === 1 ? picture : await averaged(pictures));
    },
  });
}

async function renderVideo(pipeline: Pipeline, composition: VideoConfig): Promise<void> {
  const { posterAt, subframes } = videoProps(composition);
  const fps = composition.fps / subframes;
  const directory =
    values.out === undefined ? outDir(composition.id) : resolve(values.out, composition.id);
  const span = wantedSpan(composition);
  const clip = [span.start, span.end].map((frame) => (frame / fps).toFixed(2)).join("-");
  const target = join(directory, isClip ? `clip-${clip}s` : composition.id);
  const frameDir = await mkdtemp(join(tmpdir(), "demo-video-frames-"));
  const frames = join(frameDir, "%05d.jpeg");
  await mkdir(directory, { recursive: true });

  try {
    const renderStart = performance.now();
    const durations = await renderPictures(pipeline, composition, frameDir, span);
    const mean = durations.reduce((sum, value) => sum + value, 0) / durations.length;
    console.log(`frames  ${secondsSince(renderStart)}, ${mean.toFixed(0)} ms per picture per tab`);

    const encodeStart = performance.now();
    const mp4Bytes = await encodeMp4(frames, fps, `${target}.mp4`, mp4SettingsFor(composition.id));
    console.log(`mp4     ${megabytes(mp4Bytes)}, ${secondsSince(encodeStart)}`);

    if (isClip) {
      console.log(`saved   ${target}.mp4`);
      return;
    }

    const webmStart = performance.now();
    const webmBytes = await encodeWebm(frames, fps, `${target}.webm`, mp4Bytes);
    console.log(`webm    ${megabytes(webmBytes)}, ${secondsSince(webmStart)}`);

    const poster = sharp(await pipeline.still(composition, posterAt));
    await poster.clone().webp({ quality: 82 }).toFile(`${target}-poster.webp`);
    await poster.clone().avif({ quality: 60 }).toFile(`${target}-poster.avif`);
    console.log(`saved   ${directory}`);
  } finally {
    await rm(frameDir, { force: true, recursive: true });
  }
}

await withPipeline(id, true, async (pipeline) => {
  for (const composition of pipeline.compositions) {
    await renderVideo(pipeline, composition);
  }
});
