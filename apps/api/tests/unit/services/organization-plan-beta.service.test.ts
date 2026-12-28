import { describe, expect, it, vi } from "vitest";
import {
  organizationNeedsOnboarding,
  organizationPlanService,
} from "../../../src/services/organization-plan.service.js";

vi.mock("@huglead/storage-values", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@huglead/storage-values")>()),
  launchStage: "beta",
}));

const STARTED = new Date("2026-07-01T00:00:00.000Z");

describe("access during the beta", () => {
  it.each([
    [STARTED, null, "normal"],
    [STARTED, "canceled", "normal"],
    [null, "trialing", "normal"],
    [null, "active", "normal"],
    [null, "past_due", "normal"],
    [null, null, "restricted"],
    [null, "paused", "restricted"],
    [null, "canceled", "restricted"],
  ] as const)(
    "with a start of %s and a %s subscription is %s, and only a restricted one needs onboarding",
    (betaStartedAt, status, accessState) => {
      const facts = { betaStartedAt, subscription: status === null ? null : { status } };

      expect(organizationPlanService.resolveAccessState(facts)).toBe(accessState);
      expect(organizationNeedsOnboarding(facts)).toBe(accessState === "restricted");
    },
  );
});
