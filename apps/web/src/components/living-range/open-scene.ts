import { LivingRange, type LivingRangeOptions, type SceneAssets } from "./living-range";
import { stillUrls, warmed } from "./warm-stills";

export { warmStills } from "./warm-stills";

const assets: SceneAssets = {
  packs: {
    phone: new URL("./assets/phone.bin", import.meta.url).href,
    wide: new URL("./assets/wide.bin", import.meta.url).href,
  },
  stills: stillUrls,
};

export type SceneOptions = Omit<LivingRangeOptions, "assets" | "readyStills">;

export function openScene(options: SceneOptions): LivingRange {
  return new LivingRange({ ...options, assets, readyStills: warmed.keys() });
}
