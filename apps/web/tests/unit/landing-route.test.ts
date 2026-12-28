import { routes } from "@huglead/shared/constants";
import { describe, expect, it } from "vitest";
import { restartInStage, type Stage } from "../support/launch-stage";

const live = { accessState: "normal", onboardingRequired: false, slug: "acme" } as const;
const unfinished = { ...live, accessState: "restricted", onboardingRequired: true } as const;
const ended = { ...live, accessState: "restricted" } as const;

async function landingRouteAt(launchStage: Stage) {
  restartInStage(launchStage);

  return (await import("../../src/lib/landing-route")).landingRoute;
}

describe.each(["beta", "paid"] as const)("landingRoute in the %s stage", (stage) => {
  it("sends a person with no organization or one to set up to the setup, whatever they came for", async () => {
    const landingRoute = await landingRouteAt(stage);

    expect(landingRoute(null, routes.account)).toBe(routes.onboarding);
    expect(landingRoute(unfinished, routes.account)).toBe(routes.onboarding);
  });

  it("sends an ended or paused subscription to its billing page only once there is one", async () => {
    const landingRoute = await landingRouteAt(stage);

    expect(landingRoute(ended, routes.account)).toBe(
      stage === "beta" ? routes.account : routes.organizationBilling("acme"),
    );
  });

  it("sends an organization with access to the return path, or to its leads without one", async () => {
    const landingRoute = await landingRouteAt(stage);

    expect(landingRoute(live, routes.account)).toBe(routes.account);
    expect(landingRoute(live)).toBe(routes.organizationHome("acme"));
    expect(landingRoute(live, null)).toBe(routes.organizationHome("acme"));
  });
});
