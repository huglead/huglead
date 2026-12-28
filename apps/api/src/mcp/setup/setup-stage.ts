import {
  type CampaignProduct,
  isSetUp,
  type OrganizationWithViewerAccess,
  type Product,
} from "@huglead/db";
import { launchStage, onboardingSteps } from "@huglead/shared/constants";
import { isBuildStalled } from "../../engine/profile/build-stalled.js";
import { hasCustomer } from "../../engine/profile/has-customer.js";
import { organizationNeedsOnboarding } from "../../services/organization-plan.service.js";
import { isOrganizationOwner } from "../../services/organization.service.js";

export type SetupStage =
  | "profile_to_confirm"
  | "targeting_to_confirm"
  | "profile_incomplete"
  | "no_product"
  | "payment"
  | "preview"
  | "working";

const stepOrder: readonly string[] = onboardingSteps;
const CHECKOUT_STEPS: ReadonlySet<string> = new Set(["address", "payment"]);

export function isOpenForSetup(
  organization: OrganizationWithViewerAccess,
  product: CampaignProduct | null,
): boolean {
  const [viewer] = organization.members;

  return (
    organizationNeedsOnboarding(organization) &&
    viewer !== undefined &&
    isOrganizationOwner(viewer.role) &&
    (launchStage === "beta" || product === null || !isSetUp(product))
  );
}

export function missingDetails(product: CampaignProduct): string[] {
  const { campaignGoal, description, industry, keyFeatures, name, tone } = product;
  const isMissing = {
    name: name === "",
    description: description === null,
    industry: industry === null,
    key_features: keyFeatures.length === 0,
    campaign_goal: campaignGoal === null,
    tone: tone === null,
  };

  return Object.entries(isMissing).flatMap(([field, missing]) => (missing ? [field] : []));
}

function isWorking(product: Product): boolean {
  return product.status === "building" && !isBuildStalled(product);
}

function stageWithoutStep(product: Product): SetupStage {
  if (launchStage === "paid" || product.offer === "") {
    return "no_product";
  }

  return isWorking(product) ? "working" : "targeting_to_confirm";
}

export function setupStageOf(product: CampaignProduct | null): SetupStage {
  if (product === null) {
    return "no_product";
  }

  const { onboardingStep, previewEndsAt } = product;

  if (launchStage === "paid" && previewEndsAt !== null) {
    return "preview";
  }

  if (onboardingStep === null) {
    return stageWithoutStep(product);
  }

  if (isWorking(product)) {
    return "working";
  }

  if (missingDetails(product).length > 0) {
    return "profile_incomplete";
  }

  if (launchStage === "paid" && CHECKOUT_STEPS.has(onboardingStep)) {
    return "payment";
  }

  const isPastCustomer = stepOrder.indexOf(onboardingStep) > stepOrder.indexOf("customer");
  return isPastCustomer || hasCustomer(product) ? "targeting_to_confirm" : "profile_to_confirm";
}
