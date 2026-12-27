import { onboardingSteps } from "@huglead/shared/constants";
import { describe, expect, it, vi } from "vitest";
import {
  currentOnboardingStep,
  mayHaveStarted,
  onboardingStepsOf,
  stepAfter,
  stepBefore,
  storedStepToOpen,
  type OnboardingFacts,
} from "../../src/lib/onboarding-steps";

vi.mock("@huglead/shared/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@huglead/shared/constants")>()),
  launchStage: "beta",
}));

type Product = NonNullable<OnboardingFacts["product"]>;

const PAST_REVIEW = ["leads", "address", "payment"] as const;
const WRITTEN: Product = {
  campaignGoal: "meetings",
  description: "Reminds late payers",
  idealCustomer: "Owners of small firms",
  industry: "Software",
  keyFeatures: ["Automatic reminders"],
  keywordSuggestions: ["late payment"],
  name: "Acme",
  offer: "Chases invoices",
  onboardingStep: "titles",
  preview: null,
  status: "ready",
  tone: "direct",
  website: null,
};
const PREVIEWED: Product = { ...WRITTEN, onboardingStep: "leads", preview: "started" };
const FINISHED: Product = { ...WRITTEN, onboardingStep: null };

function facts(product: Product | null): OnboardingFacts {
  return { fillsInCustomer: false, hasAddress: false, product };
}

describe("the steps of the setup during the beta", () => {
  it("end at the review, which is all that a finished product has", () => {
    expect(onboardingStepsOf(WRITTEN)).toEqual(
      onboardingSteps.filter((step) => !PAST_REVIEW.some((past) => past === step)),
    );
    expect(onboardingStepsOf(FINISHED)).toEqual(["review"]);
    expect(stepAfter("competitors", facts(PREVIEWED))).toBe("review");
    expect(stepBefore("review", PREVIEWED)).toBe("competitors");
    expect(stepBefore("review", FINISHED)).toBeNull();
  });

  it.each(PAST_REVIEW)("open the review for the %s step, stored or in the address", (step) => {
    for (const product of [WRITTEN, PREVIEWED, FINISHED]) {
      expect(currentOnboardingStep(facts(product), step)).toBe("review");
    }

    expect(currentOnboardingStep(facts({ ...WRITTEN, onboardingStep: step }), null)).toBe("review");
    expect(storedStepToOpen(facts(WRITTEN), step)).toBeNull();
    expect(storedStepToOpen(facts({ ...WRITTEN, onboardingStep: step }), "profile")).toBe(step);
  });

  it("let nobody past the first open step to the review", () => {
    const withoutGoals = facts({ ...WRITTEN, onboardingStep: "goals", tone: null });

    expect(currentOnboardingStep(facts(null), "payment")).toBe("website");
    expect(currentOnboardingStep(withoutGoals, "payment")).toBe("goals");
  });

  it("send a finished product to the review from every other step", () => {
    for (const step of [null, ...onboardingSteps]) {
      expect(currentOnboardingStep(facts(FINISHED), step)).toBe("review");
    }
  });
});

describe("mayHaveStarted", () => {
  const READY = { onboardingStep: "review", status: "ready" } as const;
  const BUILDING = { onboardingStep: "review", status: "building" } as const;
  const PAUSED = { onboardingStep: "review", status: "paused" } as const;
  const DONE = { onboardingStep: null, status: "ready" } as const;

  it.each([
    ["the first read of the page", DONE, undefined, false],
    ["no product", null, null, false],
    ["a product that isn't built", READY, READY, false],
    ["a build that begins", BUILDING, READY, true],
    ["a build that goes on", BUILDING, BUILDING, false],
    ["a build of a product made elsewhere", BUILDING, null, true],
    ["a build that paused between two reads", PAUSED, READY, true],
    ["a finished product, which a start may leave as it was", DONE, DONE, true],
  ])("tells whether another tab may have started the search: %s", (_case, next, shown, may) => {
    expect(mayHaveStarted(next, shown)).toBe(may);
  });
});
