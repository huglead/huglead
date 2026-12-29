/**
 * Splits the landing hero photo into three ridges, so the camera can travel between them.
 * Run from packages/demo-video: tsx src/videos/one-take/bake/ridges.ts
 */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { PACKAGE_ROOT } from "../../../../webpack-override.ts";

type Point = readonly [x: number, y: number];

interface Ridge {
  fill: number;
  line: readonly Point[];
  name: string;
  pinned: readonly [from: number, to: number];
  trusted: readonly [from: number, to: number];
}

interface TracedRidge {
  heights: Float32Array;
  ridge: Ridge;
}

const WIDTH = 2560;
const HEIGHT = 1707;
const WIDE = 3400;
const STRETCH = 0.55;
const FALL = 0.1;
const TONE_WIDTH = 1700;
const REACH = 24;
const TOP = 640;
const DEPTH = 1000;
const HEIGHT_STEPS = 16;
const PHOTO = join(
  PACKAGE_ROOT,
  "../../apps/web/src/components/landing/photos/hero-desktop-2560.avif",
);
const ASSETS = join(PACKAGE_ROOT, "src/videos/one-take/assets");

const near: Ridge = {
  fill: 0.62,
  line: [
    [0, 757],
    [60, 752],
    [125, 752],
    [185, 703],
    [255, 752],
    [330, 830],
    [400, 893],
    [475, 925],
    [510, 946],
    [541, 966],
    [556, 986],
    [601, 997],
    [617, 988],
    [640, 1008],
    [690, 1022],
    [765, 1046],
    [835, 1108],
    [925, 1146],
    [1010, 1197],
    [1130, 1194],
    [1230, 1225],
    [1360, 1214],
    [1490, 1230],
    [1630, 1229],
    [1740, 1263],
    [1850, 1339],
    [2060, 1450],
    [2150, 1520],
    [2190, 1590],
    [2320, 1706],
    [2560, 1706],
  ],
  name: "near",
  pinned: [470, 556],
  trusted: [0, 2300],
};

const middle: Ridge = {
  fill: 0.74,
  line: [
    [0, 1010],
    [250, 985],
    [480, 924],
    [570, 925],
    [655, 937],
    [815, 893],
    [905, 836],
    [950, 850],
    [1005, 870],
    [1050, 849],
    [1110, 876],
    [1145, 848],
    [1285, 920],
    [1405, 942],
    [1458, 976],
    [1500, 990],
    [1526, 1016],
    [1546, 1044],
    [1612, 1032],
    [1676, 1067],
    [1785, 1132],
    [1915, 1192],
    [2025, 1257],
    [2122, 1306],
    [2307, 1407],
    [2384, 1407],
    [2503, 1426],
    [2560, 1441],
  ],
  name: "middle",
  pinned: [1450, 1540],
  trusted: [520, 2540],
};

const far: Ridge = {
  fill: 0.86,
  line: [
    [0, 1045],
    [500, 1030],
    [1000, 1010],
    [1300, 985],
    [1458, 972],
    [1513, 972],
    [1556, 994],
    [1600, 988],
    [1698, 909],
    [1796, 936],
    [1850, 928],
    [1894, 963],
    [1992, 1012],
    [2111, 1034],
    [2177, 1061],
    [2286, 1028],
    [2427, 1012],
    [2560, 1026],
  ],
  name: "far",
  pinned: [0, 0],
  trusted: [1475, 2550],
};

const clamp = (value: number, from: number, until: number): number =>
  Math.min(until, Math.max(from, value));
const mix = (from: number, to: number, amount: number): number => from + (to - from) * amount;

const pixels = await sharp(PHOTO).removeAlpha().raw().toBuffer();
const light = new Float32Array(WIDTH * HEIGHT);

for (let index = 0; index < light.length; index += 1) {
  const red = pixels[index * 3] ?? 0;
  const green = pixels[index * 3 + 1] ?? 0;
  const blue = pixels[index * 3 + 2] ?? 0;
  light[index] = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
}

const at = (x: number, y: number): number =>
  light[clamp(y, 0, HEIGHT - 1) * WIDTH + clamp(x, 0, WIDTH - 1)] ?? 0;

function guideAt(line: readonly Point[], x: number): number {
  const next = line.findIndex(([pointX]) => pointX >= x);
  const [toX, toY] = line[next] ?? [x, 0];
  const [fromX, fromY] = line[next - 1] ?? [toX, toY];
  return toX === fromX ? toY : mix(fromY, toY, (x - fromX) / (toX - fromX));
}

function dropAt(x: number, y: number): number {
  let above = 0;
  let below = 0;

  for (let step = 1; step <= 5; step += 1) {
    above += at(x, y - step);
    below += at(x, y + step);
  }

  return (above - below) / 5;
}

function traced({ line, pinned, trusted: [from, to] }: Ridge): Float32Array {
  const states = REACH * 2 + 1;
  const heights = Float32Array.from({ length: WIDTH }, (_, x) => guideAt(line, x));
  let scores = new Float32Array(states);
  const cameFrom: Int16Array[] = [];

  for (let x = from; x <= to; x += 1) {
    const shift = x === from ? 0 : Math.round(guideAt(line, x)) - Math.round(guideAt(line, x - 1));
    const next = new Float32Array(states);
    const pull = x >= pinned[0] && x <= pinned[1] ? 0.02 : 0.0004;
    const back = new Int16Array(states);

    for (let state = 0; state < states; state += 1) {
      let best = -Infinity;

      for (let move = -4; move <= 4; move += 1) {
        const before = state + shift + move;
        const score = (scores[before] ?? -Infinity) - 0.0035 * Math.abs(move + shift);

        if (score > best) {
          best = score;
          back[state] = before;
        }
      }

      const y = Math.round(guideAt(line, x)) + state - REACH;
      next[state] = best + Math.max(0, dropAt(x, y)) - pull * Math.abs(state - REACH);
    }

    scores = next;
    cameFrom.push(back);
  }

  let state = scores.indexOf(Math.max(...scores));

  for (let x = to; x >= from; x -= 1) {
    heights[x] = Math.round(guideAt(line, x)) + state - REACH;
    state = cameFrom[x - from]?.[state] ?? state;
  }

  for (let step = 1; step <= 60; step += 1) {
    const amount = step / 61;
    const start = heights[from] ?? 0;
    const end = heights[to] ?? 0;

    if (from - step >= 0) {
      heights[from - step] = mix(start, guideAt(line, from - step), amount);
    }

    if (to + step < WIDTH) {
      heights[to + step] = mix(end, guideAt(line, to + step), amount);
    }
  }

  return heights;
}

function roughened(heights: Float32Array, [from, to]: Ridge["trusted"]): Float32Array {
  const ROUGH = 60;

  return heights.map((height, x) => {
    if (x >= from && x <= to) {
      return height;
    }

    const twin = clamp(x < from ? 2 * from - x : 2 * to - x, from + ROUGH, to - ROUGH);
    let sum = 0;

    for (let step = -ROUGH; step <= ROUGH; step += 1) {
      sum += heights[twin + step] ?? 0;
    }

    const distance = Math.min(1, (x < from ? from - x : x - to) / ROUGH);
    return height + ((heights[twin] ?? 0) - sum / (2 * ROUGH + 1)) * distance;
  });
}

function sourceOf(column: number): number {
  const beyond = Math.max(0, column - WIDTH + 1);
  return beyond === 0 ? WIDTH - 1 - column : Math.round(beyond * STRETCH);
}

function softened(heights: Float32Array): Float32Array {
  return heights.map((_, x) => {
    let sum = 0;
    let weights = 0;

    for (let step = -2; step <= 2; step += 1) {
      const weight = 3 - Math.abs(step);
      sum += (heights[clamp(x + step, 0, WIDTH - 1)] ?? 0) * weight;
      weights += weight;
    }

    return sum / weights;
  });
}

await mkdir(ASSETS, { recursive: true });

const ridges: readonly TracedRidge[] = [far, middle, near].map((ridge) => ({
  heights: softened(roughened(traced(ridge), ridge.trusted)),
  ridge,
}));
const lines = new Uint8Array(WIDE * ridges.length * 3);

for (const [row, { heights }] of ridges.entries()) {
  for (let column = 0; column < WIDE; column += 1) {
    const fall = Math.max(0, column - WIDTH) * FALL;
    const value = Math.round(((heights[sourceOf(column)] ?? 0) + fall) * HEIGHT_STEPS);
    lines[(row * WIDE + column) * 3] = Math.floor(value / 256);
    lines[(row * WIDE + column) * 3 + 1] = value % 256;
  }
}

await sharp(lines, { raw: { channels: 3, height: ridges.length, width: WIDE } })
  .png({ compressionLevel: 9 })
  .toFile(join(ASSETS, "ridge-lines.png"));

async function saveTone({ heights, ridge }: TracedRidge, index: number): Promise<string> {
  const hidden = ridges[index + 1]?.heights;
  const tone = new Uint8Array(WIDE * DEPTH);

  for (let column = 0; column < WIDE; column += 1) {
    const x = sourceOf(column);
    const fall = Math.round(Math.max(0, column - WIDTH) * FALL);
    const top = Math.round(heights[x] ?? 0);
    const cover = Math.round(hidden?.[x] ?? HEIGHT);
    const last = Math.max(top + 9, cover - 9);
    const isOpen = cover - top > 30;

    for (let row = 0; row < DEPTH; row += 1) {
      const y = TOP + row - fall;
      const own = isOpen ? at(x, clamp(y, top + 9, last)) : ridge.fill;
      const faded = mix(own, ridge.fill, clamp((y - last) / 160, 0, 1));
      tone[row * WIDE + column] = Math.round(faded * 255);
    }
  }

  const file = join(ASSETS, `ridge-${ridge.name}.webp`);
  const { size } = await sharp(tone, { raw: { channels: 1, height: DEPTH, width: WIDE } })
    .blur(4)
    .resize({ width: TONE_WIDTH })
    .webp({ effort: 6, quality: 96 })
    .toFile(file);
  return `${file} ${Math.round(size / 1024)} KB`;
}

console.log((await Promise.all(ridges.map(saveTone))).join("\n"));
