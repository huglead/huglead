import { random } from "remotion";
import { leads, type PublicPost } from "../../fixtures";
import { checkedHold } from "../../kit/math/motion";
import type { BubbleBody } from "./Bubble";
import { ASKER, COLUMNS, noiseOff, noiseOn, time, windowCentre } from "./timeline";

const { details, post } = leads.rachel;
const [draft] = details.messages;

if (post?.question === undefined || draft === undefined) {
  throw new Error("The fixtures no longer hold Rachel's question or message.");
}

export const ID = "across-the-street";

export const asker: PublicPost = post;
export const question = post.question;
export const message = draft;

/** You read it on the laptop, and once more in the bubble. */
const READABLE_FROM = 8.3;
checkedHold(question, time.crowd + 0.4);
checkedHold(message.text, time.enterReply - READABLE_FROM);

export const QUESTION: BubbleBody & { centre: readonly [number, number, number] } = {
  centre: [-2.3, 0.95, 0.8],
  height: 2,
  radius: 0.46,
  tail: { at: -0.2, side: "right", tip: [2.74, -0.92] },
  width: 4.7,
};

export const REPLY: BubbleBody & { centre: readonly [number, number, number] } = {
  centre: [ASKER.x + 3.72, -0.85, 0.8],
  height: 1.887,
  radius: 0.46,
  tail: { at: 1.95, side: "bottom", tip: [2.62, -1.5] },
  width: 5.85,
};

export const NOISE_SHEET = { columns: 4, rows: 3 };
export const NOISE_DESIGNS = NOISE_SHEET.columns * NOISE_SHEET.rows;
export const NOISE_RATIO = 1.62;

export interface Noise {
  body: BubbleBody;
  centre: readonly [number, number, number];
  design: number;
  id: string;
  off: number;
  on: number;
  shade: string;
  tilt: number;
  tint: string;
}

const tints = [
  { shade: "#5f78b4", tint: "#f6f9ff" },
  { shade: "#5b76c4", tint: "#d5e3ff" },
  { shade: "#93749c", tint: "#ffe3d3" },
  { shade: "#5f78b4", tint: "#ffffff" },
  { shade: "#8a7f9e", tint: "#fff0cf" },
] as const;

const VISIBLE_ROWS = 4;
/** Louder neighbours talk over the first ones, and over the question most of all. */
const SECOND_VOICES = [13, 8, 1, 15, 10, 7, 3, 12, 17, 5, 19];
const voices = [
  ...Array.from({ length: COLUMNS * VISIBLE_ROWS }, (_, cell) => ({ cell, turn: 0 })),
  ...SECOND_VOICES.map((cell, order) => ({ cell, turn: order + 1 })),
].filter(({ cell }) => cell !== ASKER.row * COLUMNS + ASKER.column);

export const noise: readonly Noise[] = voices.map(({ cell, turn }, index) => {
  const column = cell % COLUMNS;
  const row = Math.floor(cell / COLUMNS);
  const isLoud = turn > 0;
  const { x, y } = windowCentre(column, row);
  const roll = (name: string) => random(`${name}-${cell}-${turn}`);
  const width = (isLoud ? 3.5 : 2.7) + roll("width") * 0.7;
  const height = width / NOISE_RATIO;
  const shift = (roll("shift") - 0.5) * (isLoud ? 1.9 : 0.9) + (2.5 - column) * 0.14;
  const rise = (isLoud ? 1.35 : 0.8) + roll("rise") * 0.7;
  const look = tints[(cell * 3 + row + turn) % tints.length] ?? tints[0];

  return {
    body: {
      height,
      radius: 0.42,
      tail: { at: -shift * 0.55, side: "bottom", tip: [-shift * 0.8, -height / 2 - 0.42] },
      width,
    },
    centre: [x + shift, y + rise, (isLoud ? 1.9 : 0.95) + roll("depth") * 0.7 + (3 - row) * 0.1],
    design: (isLoud ? turn * 7 + 2 : index * 5) % NOISE_DESIGNS,
    id: `${column}-${row}-${turn}`,
    off: noiseOff(column, row),
    on: noiseOn(column, row) + (isLoud ? 0.6 + turn * 0.08 : 0),
    ...look,
    tilt: (roll("tilt") - 0.5) * 0.09,
  } satisfies Noise;
});
