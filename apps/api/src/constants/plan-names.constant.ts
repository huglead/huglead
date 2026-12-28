import { launchStage } from "@huglead/shared/constants";

export const planNames =
  launchStage === "beta"
    ? ({ withAccess: "beta", withoutAccess: "setup" } as const)
    : ({ withAccess: "active", withoutAccess: "none" } as const);
