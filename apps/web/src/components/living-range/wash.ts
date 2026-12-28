import {
  stillFor,
  type InkZone,
  type SceneStep,
  type SceneTheme,
  type StillPicture,
} from "./steps";

/** The colours of each still from top to bottom, for the moment before any file has arrived. */
const COLOURS = {
  dark: {
    dawn: ["#1a2a5d", "#1f3063", "#4f4c76", "#5c4c65", "#47354d", "#2e305c", "#202954"],
    gold: ["#213463", "#253a67", "#464e75", "#555167", "#715055", "#b97a5d", "#b37354"],
    night: ["#0d1847", "#101c4e", "#162456", "#182753", "#112153", "#152863", "#182d6f"],
    sunrise: ["#142357", "#182960", "#4e4978", "#584769", "#352d52", "#2d316b", "#242962"],
  },
  light: {
    dawn: ["#3c5494", "#455c98", "#7676a0", "#85758a", "#6b586d", "#535684", "#465083"],
    gold: ["#435d94", "#4a6396", "#70779c", "#7b7487", "#8c7478", "#e7c0a0", "#e3b99a"],
    morning: ["#7798c1", "#85a4c9", "#a8bdd6", "#afb7c5", "#8e8c9e", "#b1a6aa", "#e7d0c0"],
    night: ["#213377", "#263a7c", "#2f4481", "#314476", "#233870", "#2c4688", "#3858a6"],
    sunrise: ["#2f488d", "#395194", "#7370a3", "#7e6c8d", "#4d486f", "#515593", "#4c5296"],
  },
} as const;

type ZoneHalos = Readonly<Record<InkZone, number>>;

const NO_HALOS: ZoneHalos = { ground: 0, sky: 0, top: 0 };

/** Opacities: a halo helps until the still is here where the ink alone misses 4.5:1 on its colours. */
const HALOS: Readonly<Record<SceneTheme, Partial<Record<StillPicture["name"], ZoneHalos>>>> = {
  dark: { gold: { ground: 0.24, sky: 0, top: 0 } },
  light: {
    dawn: { ground: 0.08, sky: 0.08, top: 0.08 },
    gold: { ground: 0.24, sky: 0.08, top: 0.08 },
  },
};

export function washHalosFor({ name, theme }: StillPicture): ZoneHalos {
  return HALOS[theme][name] ?? NO_HALOS;
}

function coloursOf({ name, theme }: StillPicture): readonly string[] {
  if (theme === "light") {
    return COLOURS.light[name];
  }

  return name === "morning" ? COLOURS.dark.gold : COLOURS.dark[name];
}

export function washOf(picture: StillPicture): string {
  return `linear-gradient(${coloursOf(picture).join(", ")})`;
}

/** The picture whose colours lie behind a page of a step while nothing has arrived. */
export function washFor(step: SceneStep, theme: SceneTheme): StillPicture {
  return { name: step === "login" ? "night" : stillFor(step, theme), theme };
}

export type WashProperty = `--scene-wash-${SceneTheme}-${number}`;

/**
 * The colours of a step's still in both themes, from top to bottom, for the first html. The
 * `scene-wash` utility in `globals.css` takes those of the page's theme.
 */
export function washProperties(step: SceneStep): Readonly<Record<WashProperty, string>> {
  const properties: Record<WashProperty, string> = {};

  for (const theme of ["light", "dark"] as const) {
    coloursOf(washFor(step, theme)).forEach((colour, i) => {
      properties[`--scene-wash-${theme}-${i + 1}`] = colour;
    });
  }

  return properties;
}
