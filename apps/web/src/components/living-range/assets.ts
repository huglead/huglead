import { at, type Vec3, type Vec4 } from "./maths";

export const mapNames = ["albedo", "cover", "depth", "mask", "normal", "suna", "sunb"] as const;

export type MapName = (typeof mapNames)[number];

export const TERRAIN = { bounce: 100, ground: 400, ridge: 257 };
export const DOME = { columns: 49, moments: 41, rows: 61 };

export interface SunSample {
  readonly ambient: Vec3;
  readonly ambientLum: number;
  readonly ambientX: Vec3;
  readonly ambientY: Vec3;
  readonly ambientZ: Vec3;
  readonly cirrusSun: Vec3;
  readonly meterLum: number;
  readonly sunColour: Vec3;
}

interface PackIndex {
  readonly block: Range;
  readonly crop: Vec4;
  readonly height: number;
  readonly light: Range;
  readonly maps: Readonly<Record<MapName, Range>>;
  readonly skyHigh: number;
  readonly skyLow: number;
  readonly width: number;
}

type Range = readonly [start: number, end: number, type: string];

interface LightTable {
  readonly ridge: readonly number[];
  readonly summit: Vec3;
  readonly track: readonly SunSample[];
}

export interface ScenePack extends LightTable {
  /** The part of the stage the maps cover. */
  readonly crop: Vec4;
  readonly ground: Uint16Array;
  readonly height: number;
  readonly maps: Readonly<Record<MapName, ImageBitmap>>;
  readonly sky: Float32Array;
  readonly snow: Uint16Array;
  readonly width: number;
}

export type Rest = () => Promise<void>;

/** Tells a watch when this code works and when it only waits. */
export interface Turns {
  readonly pause: () => void;
  readonly rest: Rest;
  readonly resume: () => void;
}

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));

  return new Response(stream).arrayBuffer();
}

/** Reads one plane of 16 bit values, stored as differences from their neighbours. */
function readPlane(bytes: Uint8Array, start: number, length: number, width: number, step: number) {
  const plane = new Uint16Array(length);

  for (let i = 0; i < length; i++) {
    const coded = at(bytes, start + i) | (at(bytes, start + length + i) << 8);
    const change = coded & 1 ? -(coded + 1) / 2 : coded / 2;
    const left = i % width >= step ? at(plane, i - step) : 0;
    const above = i >= width ? at(plane, i - width) : 0;
    const corner = i >= width && i % width >= step ? at(plane, i - width - step) : 0;

    plane[i] = left + above - corner + change;
  }

  return plane;
}

async function readMap(bytes: Uint8Array<ArrayBuffer>, type: string): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([bytes], { type }), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
}

/** Waits for those that are still being decoded when another one has already failed. */
async function closeAll(opening: readonly Promise<ImageBitmap>[]): Promise<void> {
  for (const map of await Promise.allSettled(opening)) {
    if (map.status === "fulfilled") {
      map.value.close();
    }
  }
}

/** The maps keep their memory until someone closes them: this when it fails, else the caller. */
export async function readPack(file: ArrayBuffer, turns: Turns): Promise<ScenePack> {
  const opening: Promise<ImageBitmap>[] = [];

  try {
    return await unpack(file, turns, opening);
  } catch (error) {
    void closeAll(opening);

    throw error;
  }
}

async function unpack(
  file: ArrayBuffer,
  turns: Turns,
  opening: Promise<ImageBitmap>[],
): Promise<ScenePack> {
  turns.resume();

  const start = 4 + new DataView(file).getUint32(0, true);
  const index: PackIndex = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, start - 4)));
  const slice = ([from, to]: Range) => new Uint8Array(file, start + from, to - from);
  const map = (name: MapName) => {
    const bitmap = readMap(slice(index.maps[name]), index.maps[name][2]);

    opening.push(bitmap);

    return bitmap;
  };
  const decoded = Promise.all([
    map("albedo"),
    map("cover"),
    map("depth"),
    map("mask"),
    map("normal"),
    map("suna"),
    map("sunb"),
    inflate(slice(index.block)),
    inflate(slice(index.light)),
  ]);

  turns.pause();

  const [albedo, cover, depth, mask, normal, suna, sunb, block, light] = await decoded;

  turns.resume();

  const bytes = new Uint8Array(block);
  const { columns, moments, rows } = DOME;
  const groundLength = TERRAIN.ground ** 2;
  const snowLength = TERRAIN.bounce ** 2;
  const ground = readPlane(bytes, 0, groundLength, TERRAIN.ground, 1);
  const snow = readPlane(bytes, 2 * groundLength, snowLength, TERRAIN.bounce, 1);

  await turns.rest();

  const skyStart = 2 * (groundLength + snowLength);
  const logSky = readPlane(bytes, skyStart, moments * rows * columns * 3, columns * 3, 3);

  await turns.rest();

  const range = (index.skyHigh - index.skyLow) / 8191;
  const sky = new Float32Array(logSky.length);

  for (let i = 0; i < sky.length; i++) {
    sky[i] = Math.exp(index.skyLow + range * at(logSky, i));
  }

  await turns.rest();

  const table: LightTable = JSON.parse(new TextDecoder().decode(light));

  await turns.rest();

  return {
    ...table,
    crop: index.crop,
    ground,
    height: index.height,
    maps: { albedo, cover, depth, mask, normal, suna, sunb },
    sky,
    snow,
    width: index.width,
  };
}

export async function fetchPack(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { priority: "low", signal });

  if (!response.ok) {
    throw new Error(`The scene's maps did not load: ${response.status}`);
  }

  return response.arrayBuffer();
}
