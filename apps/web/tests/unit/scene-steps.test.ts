import { onboardingSteps } from "@huglead/shared/constants";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { authSceneSteps } from "../../src/components/auth/auth-scene.constant";
import { sceneFor, sceneSteps, stillFor } from "../../src/components/living-range/steps";
import { stillFileFor } from "../../src/components/living-range/stills";

const SIZES = [
  { height: 900, width: 1440 },
  { height: 1080, width: 2560 },
  { height: 844, width: 390 },
  { height: 390, width: 844 },
  { height: 1180, width: 820 },
];

describe("the steps of the scene", () => {
  it("has a light for every page of log in, sign up and onboarding", () => {
    expect(sceneSteps).toEqual(
      expect.arrayContaining([...Object.values(authSceneSteps), ...onboardingSteps]),
    );
  });

  it("never lets the light fall on the way from log in to the confirmed payment", () => {
    const positions = sceneSteps
      .slice(0, sceneSteps.indexOf("confirming") + 1)
      .map((step) => sceneFor(step).light.sun);

    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });

  it("has a picture for every step, theme and shape of window", () => {
    const files = sceneSteps.flatMap((step) =>
      (["dark", "light"] as const).flatMap((theme) =>
        [stillFor(step, theme), "night" as const].flatMap((name) =>
          SIZES.map((size) => stillFileFor({ name, theme }, size)),
        ),
      ),
    );
    const missing = files.filter(
      (file) =>
        !existsSync(
          new URL(`../../src/components/living-range/assets/${file}.avif`, import.meta.url),
        ),
    );

    expect(missing).toEqual([]);
  });
});
