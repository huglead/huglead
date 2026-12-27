export interface Mp4Settings {
  /** x264's quality for the first try, where lower is better. A file over the limit is tried again at a worse one. */
  crf: number;
  maxMegabytes: number;
  preset: string;
  x264: readonly string[];
}

const STANDARD: Mp4Settings = { crf: 20, maxMegabytes: 3, preset: "slow", x264: [] };

/** A video whose encoding was tuned by eye goes here, so that `render` gives the same quality again. */
const TUNED = new Map<string, Partial<Mp4Settings>>([
  [
    "one-take",
    {
      crf: 25,
      maxMegabytes: 5,
      preset: "veryslow",
      x264: [
        // Only one keyframe: a new one in a slow shot can show as a small jump.
        ...["keyint=infinite", "scenecut=0"],
        // More bits for dark and flat areas, where gradients band first.
        ...["aq-mode=3", "aq-strength=0.9"],
        ...["psy-rd=0.6,0", "deblock=1,1"],
        // More bits for colour, or the mist at dusk gets pink patches.
        "chroma-qp-offset=-6",
      ],
    },
  ],
]);

export function mp4SettingsFor(id: string): Mp4Settings {
  return { ...STANDARD, ...TUNED.get(id) };
}
