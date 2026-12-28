import type { Weather } from "./light";

export type SceneInk = "dark" | "light";
export type SceneTheme = "dark" | "light";

/** The bar at the top and the words above the card stand on the sky, the button below it on fog. */
export type InkZone = "ground" | "sky" | "top";
export type SceneInks = Readonly<Record<InkZone, SceneInk>>;

export const sceneSteps = [
  "login",
  "auth",
  "signupProfile",
  "signupTerms",
  "inbox",
  "website",
  "analyzing",
  "profile",
  "accounts",
  "goals",
  "customer",
  "titles",
  "companies",
  "exclusions",
  "signals",
  "keywords",
  "competitors",
  "review",
  "searching",
  "leads",
  "address",
  "payment",
  "confirming",
  "error",
] as const;

export type SceneStep = (typeof sceneSteps)[number];

export type StillName = "dawn" | "gold" | "morning" | "night" | "sunrise";

export interface StillPicture {
  readonly name: StillName;
  readonly theme: SceneTheme;
}

interface StepLight {
  /** Where the exposure and the fog are on the way from night (0) to morning (1). */
  readonly grade: number;
  readonly still: StillName;
  /** Where the sun is on that way. */
  readonly sun: number;
}

interface StepScene {
  /** How far the light creeps on while the step is open, and how slowly, in seconds. */
  readonly creep: readonly [distance: number, seconds: number];
  readonly dark: StepLight;
  readonly light: StepLight;
  readonly weather?: Partial<Weather>;
  /** Speed of the wind. */
  readonly wind?: number;
}

const WAITING = 1.7;
const calm: Partial<Weather> = {
  banner: 0.15,
  cirrus: 1.35,
  looseCloud: 0.35,
  sunlight: 0.72,
};

function early(position: number, still: StillName): Pick<StepScene, "dark" | "light"> {
  const light: StepLight = { grade: position, still, sun: position };

  return { dark: light, light };
}

function late(
  light: readonly [position: number, still: StillName],
  dark: readonly [sun: number, grade: number],
): Pick<StepScene, "dark" | "light"> {
  const [position, still] = light;

  return {
    dark: { grade: dark[1], still: "gold", sun: dark[0] },
    light: { grade: position, still, sun: position },
  };
}

const scenes: Readonly<Record<SceneStep, StepScene>> = {
  login: { ...early(0.45, "sunrise"), creep: [0.032, 26] },
  auth: { ...early(0.45, "sunrise"), creep: [0.032, 26] },
  signupProfile: { ...early(0.468, "sunrise"), creep: [0.02, 20] },
  signupTerms: { ...early(0.484, "sunrise"), creep: [0.014, 16] },
  inbox: { ...early(0.498, "sunrise"), creep: [0.014, 16], wind: WAITING },
  website: { ...early(0.515, "dawn"), creep: [0.009, 12] },
  analyzing: { ...early(0.538, "dawn"), creep: [0.014, 12], wind: WAITING },
  profile: { ...early(0.558, "dawn"), creep: [0.008, 12] },
  accounts: { ...early(0.575, "dawn"), creep: [0.008, 12] },
  goals: { ...early(0.591, "dawn"), creep: [0.008, 12] },
  customer: {
    ...late([0.609, "gold"], [0.609, 0.609]),
    creep: [0.02, 20],
    wind: WAITING,
  },
  titles: { ...late([0.626, "gold"], [0.63, 0.617]), creep: [0.008, 12] },
  companies: {
    ...late([0.64, "gold"], [0.645, 0.624]),
    creep: [0.008, 12],
    weather: { banner: 1.15, cirrus: 0.55, sea: 0.012 },
  },
  exclusions: {
    ...late([0.649, "gold"], [0.658, 0.63]),
    creep: [0.006, 12],
    weather: { cirrus: 1.35, looseCloud: 1.3 },
  },
  signals: {
    ...late([0.75, "morning"], [0.672, 0.636]),
    creep: [0.008, 12],
    weather: { cirrus: 0.6, exposure: 1.09 },
  },
  keywords: {
    ...late([0.775, "morning"], [0.686, 0.641]),
    creep: [0.008, 12],
    weather: { exposure: 1.05 },
  },
  competitors: {
    ...late([0.8, "morning"], [0.7, 0.645]),
    creep: [0.008, 12],
    weather: { looseCloud: 1.4, sea: 0.015 },
  },
  review: {
    ...late([0.83, "morning"], [0.714, 0.648]),
    creep: [0.008, 12],
    weather: { banner: 1.15, cirrus: 0.7 },
  },
  searching: {
    ...late([0.86, "morning"], [0.728, 0.651]),
    creep: [0.016, 20],
    weather: { looseCloud: 1.5 },
    wind: WAITING,
  },
  leads: { ...late([0.89, "morning"], [0.742, 0.653]), creep: [0.008, 12] },
  address: {
    ...late([0.925, "morning"], [0.756, 0.654]),
    creep: [0.008, 12],
    weather: { cirrus: 1.4 },
  },
  payment: { ...late([0.96, "morning"], [0.77, 0.655]), creep: [0.008, 12] },
  confirming: {
    ...late([0.99, "morning"], [0.784, 0.656]),
    creep: [0.01, 12],
    wind: WAITING,
  },
  error: { ...early(0.515, "dawn"), creep: [0.004, 12], weather: calm, wind: 0.45 },
};

export function sceneFor(step: SceneStep): StepScene {
  return scenes[step];
}

export function stillFor(step: SceneStep, theme: SceneTheme): StillName {
  return scenes[step][theme].still;
}

/** The dark theme stays dark enough for white text in all its lights. */
export function inksOn({ name, theme }: StillPicture): SceneInks {
  const isDay = theme === "light" && name === "morning";
  const isGold = theme === "light" && name === "gold";
  const sky = isDay ? "dark" : "light";

  return { ground: isDay || isGold ? "dark" : "light", sky, top: sky };
}

export function inksFor(step: SceneStep, theme: SceneTheme): SceneInks {
  return inksOn({ name: stillFor(step, theme), theme });
}
