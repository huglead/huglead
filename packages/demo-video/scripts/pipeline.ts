import { time } from "@huglead/shared/constants";
import { bundle } from "@remotion/bundler";
import {
  getCompositions,
  openBrowser,
  renderFrames,
  renderStill,
  type RenderFramesOptions,
} from "@remotion/renderer";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseEnv } from "node:util";
import type { VideoConfig } from "remotion";
import * as z from "zod";
import { browserSettings } from "../browser.ts";
import { textureCompositionId, textureFile } from "../src/video.ts";
import { ENV_FILE, PACKAGE_ROOT, REGISTRY_FILE, webpackOverride } from "../webpack-override.ts";

const OUT_DIR = join(PACKAGE_ROOT, "out");
const PUBLIC_DIR = join(OUT_DIR, "public");
const TEST_PREFIX = "test-";
const TEXTURE_PREFIX = "texture-";
const ALL = "all";

export const DEFAULT_CONCURRENCY = 4;

const PropsSchema = z.object({
  motionBlur: z
    .object({
      ranges: z.array(z.tuple([z.number(), z.number()])),
      samples: z.int().min(2),
    })
    .optional(),
  posterAt: z.number(),
  subframes: z.int().positive(),
});

type Frames = Pick<RenderFramesOptions, "frames" | "onFrameBuffer">;

export interface Pipeline {
  compositions: readonly VideoConfig[];
  frames: (composition: VideoConfig, concurrency: number, options: Frames) => Promise<number[]>;
  still: (composition: VideoConfig, seconds: number) => Promise<Buffer>;
}

export function secondsSince(start: number): string {
  return `${((performance.now() - start) / time.ONE_SECOND).toFixed(0)} s`;
}

export function outDir(id: string): string {
  return join(OUT_DIR, id);
}

export function videoProps({ props }: VideoConfig): z.infer<typeof PropsSchema> {
  return PropsSchema.parse(props);
}

function registryFor(id: string): string {
  if (id === ALL || id.startsWith(TEST_PREFIX)) {
    return REGISTRY_FILE;
  }

  const file = resolve(PACKAGE_ROOT, "src/videos", id, "index.tsx");

  if (!existsSync(file)) {
    throw new Error(`No video "${id}": ${file} does not exist.`);
  }

  return file;
}

function chosen(all: readonly VideoConfig[], id: string): VideoConfig[] {
  const videos = all.filter((video) =>
    id === ALL
      ? !video.id.startsWith(TEST_PREFIX) && !video.id.startsWith(TEXTURE_PREFIX)
      : video.id === id,
  );

  if (videos.length === 0) {
    throw new Error(`No composition "${id}": its folder name and its id must be the same.`);
  }

  return videos;
}

export async function withPipeline(
  id: string,
  blurred: boolean,
  work: (pipeline: Pipeline) => Promise<void>,
): Promise<void> {
  const serveUrl = await mkdtemp(join(tmpdir(), "demo-video-bundle-"));
  const start = performance.now();
  await mkdir(PUBLIC_DIR, { recursive: true });
  await bundle({
    entryPoint: join(PACKAGE_ROOT, "src/index.ts"),
    outDir: serveUrl,
    publicDir: PUBLIC_DIR,
    webpackOverride: webpackOverride(registryFor(id)),
  });
  console.log(`bundle  ${secondsSince(start)}`);

  const envVariables = Object.fromEntries(
    Object.entries(parseEnv(await readFile(ENV_FILE, "utf8"))).map(([key, value]) => [
      key,
      value ?? "",
    ]),
  );
  const browser = await openBrowser("chrome", browserSettings);
  const shared = {
    ...browserSettings,
    envVariables,
    inputProps: { blurred },
    logLevel: "error",
    puppeteerInstance: browser,
    serveUrl,
  } as const;

  try {
    const all = await getCompositions(serveUrl, shared);
    const compositions = chosen(all, id);

    for (const video of compositions) {
      const prefix = textureCompositionId(video.id, "");

      for (const composition of all.filter((entry) => entry.id.startsWith(prefix))) {
        const file = textureFile(video.id, composition.id.slice(prefix.length));
        const output = join(PUBLIC_DIR, file);
        const served = join(serveUrl, "public", file);
        await renderStill({ ...shared, composition, imageFormat: "png", output });
        await mkdir(dirname(served), { recursive: true });
        await cp(output, served);
      }
    }

    await work({
      compositions,
      frames: async (composition, concurrency, options) => {
        const durations: number[] = [];
        await renderFrames({
          ...shared,
          ...options,
          composition,
          concurrency,
          imageFormat: "jpeg",
          jpegQuality: 100,
          onFrameUpdate: (_rendered, _frame, milliseconds) => {
            durations.push(milliseconds);
          },
          onStart: ({ frameCount }) => console.log(`${composition.id}: ${frameCount} pictures`),
          outputDir: null,
        });
        return durations;
      },
      still: async (composition, seconds) => {
        const last = composition.durationInFrames - 1;
        const { buffer } = await renderStill({
          ...shared,
          composition,
          frame: Math.min(last, Math.round(seconds * composition.fps)),
          imageFormat: "png",
        });

        if (buffer === null) {
          throw new Error(`${composition.id}: the still at ${seconds} s came back empty.`);
        }

        return buffer;
      },
    });
  } finally {
    await browser.close({ silent: true });
    await rm(serveUrl, { force: true, recursive: true });
  }
}
