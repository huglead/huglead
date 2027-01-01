import {
  authQueryParams,
  launchStage,
  onboardingSteps,
  routes,
  type OnboardingStep,
} from "@huglead/shared/constants";
import type { OrganizationDto, ProductDto } from "@huglead/shared/dtos";
import { websiteAddress } from "@huglead/shared/utils";

const isBeta = launchStage === "beta";
const REVIEW_STEP: OnboardingStep = "review";
const CHECKOUT_STEPS: readonly OnboardingStep[] = ["address", "payment"];
const setupSteps = isBeta
  ? onboardingSteps.slice(0, onboardingSteps.indexOf(REVIEW_STEP) + 1)
  : onboardingSteps;
const finishedSetupSteps = isBeta ? [REVIEW_STEP] : CHECKOUT_STEPS;
const lastStep = isBeta ? REVIEW_STEP : "payment";
const openLinks = isBeta ? (["leads", ...CHECKOUT_STEPS] as const) : CHECKOUT_STEPS;

export const onboardingQueryParams = {
  NEW: "new",
  ORGANIZATION: "organization",
  STEP: "step",
  WEBSITE: authQueryParams.WEBSITE,
} as const;

type OnboardingProduct = Pick<
  ProductDto,
  | "campaignGoal"
  | "description"
  | "idealCustomer"
  | "industry"
  | "keyFeatures"
  | "keywordSuggestions"
  | "name"
  | "offer"
  | "onboardingStep"
  | "preview"
  | "status"
  | "tone"
  | "website"
>;

type ProductBuild = Pick<ProductDto, "onboardingStep" | "status">;

export interface OnboardingFacts {
  fillsInCustomer: boolean;
  hasAddress: boolean;
  product: OnboardingProduct | null;
}

type StepCheck = (facts: OnboardingFacts) => boolean;

function hasProfile(product: OnboardingProduct): boolean {
  return (
    product.name !== "" &&
    product.industry !== null &&
    product.description !== null &&
    product.keyFeatures.length > 0
  );
}

function hasGoals({ campaignGoal, tone }: OnboardingProduct): boolean {
  return campaignGoal !== null && tone !== null;
}

function isCustomerWritten({
  idealCustomer,
  keywordSuggestions,
  offer,
}: OnboardingProduct): boolean {
  return offer !== "" && idealCustomer !== "" && keywordSuggestions.length > 0;
}

export function hasPreview(product: OnboardingProduct | null): boolean {
  return product !== null && product.preview !== null;
}

function isPlanningPreview(product: OnboardingProduct): boolean {
  const { preview, status } = product;

  return (
    status === "building" &&
    (preview === "planning" || (preview === "started" && isCustomerWritten(product)))
  );
}

function isBuildingProfile(product: OnboardingProduct): boolean {
  return product.status === "building" && !isPlanningPreview(product);
}

export function hasWrittenCustomer(product: OnboardingProduct | null): boolean {
  return product !== null && !isBuildingProfile(product) && isCustomerWritten(product);
}

export function isWritingCustomer(product: OnboardingProduct | null): boolean {
  return (
    product !== null &&
    isBuildingProfile(product) &&
    hasProfile(product) &&
    hasGoals(product) &&
    !isCustomerWritten(product)
  );
}

export function isReadingWebsite(product: OnboardingProduct | null): boolean {
  return product !== null && isBuildingProfile(product) && !isWritingCustomer(product);
}

export function isProfileFromWebsite({
  campaignGoal,
  idealCustomer,
  offer,
  website,
}: OnboardingProduct): boolean {
  return website !== null && offer !== "" && idealCustomer !== "" && campaignGoal === null;
}

function isPastCustomer({ onboardingStep }: OnboardingProduct): boolean {
  return (
    onboardingStep !== null &&
    onboardingSteps.indexOf(onboardingStep) > onboardingSteps.indexOf("customer")
  );
}

function hasCustomer({ fillsInCustomer, product }: OnboardingFacts): boolean {
  return (
    product !== null && (fillsInCustomer || isPastCustomer(product) || hasWrittenCustomer(product))
  );
}

const isStepDone: Readonly<Partial<Record<OnboardingStep, StepCheck>>> = {
  website: ({ product }) =>
    product !== null && product.onboardingStep !== null && !isReadingWebsite(product),
  profile: ({ product }) => product !== null && hasProfile(product),
  goals: ({ product }) => product !== null && hasGoals(product),
  customer: hasCustomer,
  address: ({ hasAddress }) => hasAddress,
};

export function onboardingStepsOf(product: OnboardingProduct | null): readonly OnboardingStep[] {
  return product !== null && product.onboardingStep === null && product.offer !== ""
    ? finishedSetupSteps
    : setupSteps;
}

export function readOnboardingStep(value: string | null): OnboardingStep | null {
  return onboardingSteps.find((step) => step === value) ?? null;
}

function cannotGoBackFrom(step: OnboardingStep, product: OnboardingProduct | null): boolean {
  return step === "leads" && product !== null && isPlanningPreview(product);
}

export function currentOnboardingStep(
  facts: OnboardingFacts,
  requested: OnboardingStep | null,
): OnboardingStep {
  const steps = onboardingStepsOf(facts.product);
  const furthest = steps.find((step) => isStepDone[step]?.(facts) === false) ?? lastStep;
  const asked = requested ?? facts.product?.onboardingStep ?? furthest;
  const isGone = !setupSteps.includes(asked) || (asked === "leads" && !hasPreview(facts.product));
  const wanted = isGone ? REVIEW_STEP : asked;
  const isReachable = steps.includes(wanted) && steps.indexOf(wanted) <= steps.indexOf(furthest);
  const step = isReachable ? wanted : furthest;

  if (cannotGoBackFrom("leads", facts.product) && steps.indexOf(step) < steps.indexOf("leads")) {
    return "leads";
  }

  return step === "customer" && hasCustomer(facts) ? "titles" : step;
}

export function storedStepToOpen(
  facts: OnboardingFacts,
  requested: OnboardingStep | null,
): OnboardingStep | null {
  const stored = facts.product?.onboardingStep ?? null;

  if (stored === null || requested === null) {
    return null;
  }

  const opened = currentOnboardingStep(facts, requested);
  const isOpenLink = openLinks.includes(requested) && opened !== "customer";

  return isOpenLink || currentOnboardingStep(facts, stored) === opened ? null : stored;
}

function mayTakeWebsite(product: OnboardingProduct): boolean {
  return product.website === null && product.status !== "building" && !hasPreview(product);
}

export function carriedWebsite(
  query: Pick<URLSearchParams, "get">,
  product: OnboardingProduct | null,
): string | null {
  const step = query.get(onboardingQueryParams.STEP);
  const isForWebsiteStep = step === null || step === "website";

  return isForWebsiteStep && (product === null || mayTakeWebsite(product))
    ? websiteAddress(query.get(onboardingQueryParams.WEBSITE))
    : null;
}

const isStepSkipped: Readonly<Partial<Record<OnboardingStep, StepCheck>>> = {
  customer: hasCustomer,
  leads: ({ product }) => !hasPreview(product),
  address: ({ hasAddress }) => hasAddress,
};

export function stepAfter(step: OnboardingStep, facts: OnboardingFacts): OnboardingStep {
  const steps = onboardingStepsOf(facts.product);
  const next = steps
    .slice(steps.indexOf(step) + 1)
    .find((candidate) => isStepSkipped[candidate]?.(facts) !== true);

  return next ?? step;
}

export function stepBefore(
  step: OnboardingStep,
  product: OnboardingProduct | null,
): OnboardingStep | null {
  if (cannotGoBackFrom(step, product)) {
    return null;
  }

  const steps = onboardingStepsOf(product);
  const previous = steps
    .slice(0, steps.indexOf(step))
    .findLast(
      (candidate) => candidate !== "customer" && (candidate !== "leads" || hasPreview(product)),
    );

  return previous ?? null;
}

export function mayHaveStarted(
  read: ProductBuild | null,
  shown: ProductBuild | null | undefined,
): boolean {
  return (
    read !== null &&
    shown !== undefined &&
    (read.onboardingStep === null || read.status !== shown?.status)
  );
}

export function isAdditionalOrganization(
  organizations: readonly OrganizationDto[],
  organizationId: string | null,
): boolean {
  const current = organizations.find(({ id }) => id === organizationId);

  return (
    current !== undefined &&
    organizations.some(
      ({ createdAt, viewerRole }) => viewerRole === "owner" && createdAt < current.createdAt,
    )
  );
}

export interface OnboardingLocation {
  organizationId: string;
  returnPath: string | null;
  step: OnboardingStep;
  website?: string | null;
}

export function onboardingHref({
  organizationId,
  returnPath,
  step,
  website = null,
}: OnboardingLocation): string {
  const params = new URLSearchParams({
    [onboardingQueryParams.ORGANIZATION]: organizationId,
    [onboardingQueryParams.STEP]: step,
    ...(website === null ? {} : { [onboardingQueryParams.WEBSITE]: website }),
    ...(returnPath === null ? {} : { [authQueryParams.RETURN_PATH]: returnPath }),
  });

  return `${routes.onboarding}?${params.toString()}`;
}
