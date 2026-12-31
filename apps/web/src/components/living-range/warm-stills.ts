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
import { isTooSlowHere, prefersStill } from "./memory";
import { stillFor, type SceneTheme, type StillPicture } from "./steps";
import { decodeStill, stillFileFor, type StillFile } from "./stills";

export const stillUrls: Readonly<Record<StillFile, string>> = {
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
};

export const warmed = new Map<StillFile, HTMLImageElement>();

async function warm(picture: StillPicture, priority: "high" | "low"): Promise<HTMLImageElement> {
  const file = stillFileFor(picture, { height: window.innerHeight, width: window.innerWidth });
  const image = warmed.get(file) ?? (await decodeStill(stillUrls[file], priority));

  warmed.set(file, image);

  return image;
}

function firstPicture(theme: SceneTheme): StillPicture {
  return { name: prefersStill() || isTooSlowHere() ? stillFor("login", theme) : "night", theme };
}

export function warmFirstStill(theme: SceneTheme): Promise<HTMLImageElement> {
  return warm(firstPicture(theme), "low");
}

export async function warmStills(theme: SceneTheme): Promise<void> {
  await warm(firstPicture(theme), "high");
  await warm({ name: stillFor("login", theme), theme }, "low");
}
