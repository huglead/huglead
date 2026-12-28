export interface Mp4Settings {
  /** x264's quality for the first try, where lower is better. A file over the limit is tried again at a worse one. */
  crf: number;
  maxMegabytes: number;
  preset: string;
  x264: readonly string[];
}

const STANDARD: Mp4Settings = { crf: 20, maxMegabytes: 3, preset: "slow", x264: [] };

/** For long, slow gradients. `grain` keeps texture and `color` guards the mist at dusk from pink patches. */
function skyParams({ color, grain }: Record<"color" | "grain", number>): readonly string[] {
  return [
    // Only one keyframe: a new one in a slow shot can show as a small jump.
    ...["keyint=infinite", "scenecut=0"],
    // More bits for dark and flat areas, where gradients band first.
    ...["aq-mode=3", "aq-strength=0.9"],
    ...[`psy-rd=${grain},0`, "deblock=1,1"],
    `chroma-qp-offset=${color}`,
  ];
}

/** A video whose encoding was tuned by eye goes here, so that `render` gives the same quality again. */
const TUNED = new Map<string, Partial<Mp4Settings>>([
  [
    "one-take",
    { crf: 25, maxMegabytes: 5, preset: "veryslow", x264: skyParams({ color: -6, grain: 0.6 }) },
  ],
  [
    "one-take-phone",
    { crf: 28, maxMegabytes: 2, preset: "veryslow", x264: skyParams({ color: -4, grain: 0 }) },
  ],
]);

export function mp4SettingsFor(id: string): Mp4Settings {
  return { ...STANDARD, ...TUNED.get(id) };
}
