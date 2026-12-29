import darkDawnLandscape from "./assets/dark-dawn-landscape.avif";
import darkDawnPortrait from "./assets/dark-dawn-portrait.avif";
import darkGoldLandscape from "./assets/dark-gold-landscape.avif";
import darkGoldPortrait from "./assets/dark-gold-portrait.avif";
import darkNightLandscape from "./assets/dark-night-landscape.avif";
import darkNightPortrait from "./assets/dark-night-portrait.avif";
import darkSunriseLandscape from "./assets/dark-sunrise-landscape.avif";
import darkSunrisePortrait from "./assets/dark-sunrise-portrait.avif";
import lightDawnLandscape from "./assets/light-dawn-landscape.avif";
import lightDawnPortrait from "./assets/light-dawn-portrait.avif";
import lightGoldLandscape from "./assets/light-gold-landscape.avif";
import lightGoldPortrait from "./assets/light-gold-portrait.avif";
import lightMorningLandscape from "./assets/light-morning-landscape.avif";
import lightMorningPortrait from "./assets/light-morning-portrait.avif";
import lightNightLandscape from "./assets/light-night-landscape.avif";
import lightNightPortrait from "./assets/light-night-portrait.avif";
import lightSunriseLandscape from "./assets/light-sunrise-landscape.avif";
import lightSunrisePortrait from "./assets/light-sunrise-portrait.avif";
import { LivingRange, type LivingRangeOptions, type SceneAssets } from "./living-range";
import { isTooSlowHere, prefersStill } from "./memory";
import { stillFor, type SceneTheme, type StillPicture } from "./steps";
import { decodeStill, stillFileFor, type StillFile } from "./stills";

const assets: SceneAssets = {
  packs: {
    phone: new URL("./assets/phone.bin", import.meta.url).href,
    wide: new URL("./assets/wide.bin", import.meta.url).href,
  },
  stills: {
    "dark-dawn-landscape": darkDawnLandscape.src,
    "dark-dawn-portrait": darkDawnPortrait.src,
    "dark-gold-landscape": darkGoldLandscape.src,
    "dark-gold-portrait": darkGoldPortrait.src,
    "dark-night-landscape": darkNightLandscape.src,
    "dark-night-portrait": darkNightPortrait.src,
    "dark-sunrise-landscape": darkSunriseLandscape.src,
    "dark-sunrise-portrait": darkSunrisePortrait.src,
    "light-dawn-landscape": lightDawnLandscape.src,
    "light-dawn-portrait": lightDawnPortrait.src,
    "light-gold-landscape": lightGoldLandscape.src,
    "light-gold-portrait": lightGoldPortrait.src,
    "light-morning-landscape": lightMorningLandscape.src,
    "light-morning-portrait": lightMorningPortrait.src,
    "light-night-landscape": lightNightLandscape.src,
    "light-night-portrait": lightNightPortrait.src,
    "light-sunrise-landscape": lightSunriseLandscape.src,
    "light-sunrise-portrait": lightSunrisePortrait.src,
  },
};

const warmed = new Map<StillFile, HTMLImageElement>();

export type SceneOptions = Omit<LivingRangeOptions, "assets" | "readyStills">;

export function openScene(options: SceneOptions): LivingRange {
  return new LivingRange({ ...options, assets, readyStills: warmed.keys() });
}

async function warmStill(picture: StillPicture, priority: "high" | "low"): Promise<void> {
  const size = { height: window.innerHeight, width: window.innerWidth };
  const file = stillFileFor(picture, size);

  warmed.set(file, await decodeStill(assets.stills[file], priority));
}

export async function warmStills(theme: SceneTheme): Promise<void> {
  const sunrise = { name: stillFor("login", theme), theme };

  if (prefersStill() || isTooSlowHere()) {
    await warmStill(sunrise, "high");
  } else {
    await warmStill({ name: "night", theme }, "high");
    await warmStill(sunrise, "low");
  }
}
