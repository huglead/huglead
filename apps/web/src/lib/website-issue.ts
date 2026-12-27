import { errors, launchStage } from "@huglead/shared/constants";
import type { ProductAnalysisDto, ProductDto } from "@huglead/shared/dtos";
import { ApiError } from "./api-response";
import { LEAD_LIMIT_REACHED } from "./lead-limit";

type AnalysisRefusal = Extract<ProductAnalysisDto, { status: "refused" }>["reason"];

export type OnboardingRefusal = AnalysisRefusal | "organization_limit";

export type WebsiteIssue = OnboardingRefusal | "unread";

interface WebsiteIssueHelp {
  keepsWebsite: boolean;
  message: string;
  offers: "form" | "nothing" | "organizations";
}

const refusalsByError: ReadonlyMap<string, OnboardingRefusal> = new Map([
  [errors.ORGANIZATION_LIMIT_REACHED, "organization_limit"],
  [errors.WEBSITE_NOT_FOUND, "not_found"],
  [errors.WEBSITE_NOT_PUBLIC, "not_public"],
]);

export const websiteIssueHelp: Readonly<Record<WebsiteIssue, WebsiteIssueHelp>> = {
  lead_limit_reached: {
    keepsWebsite: false,
    message: LEAD_LIMIT_REACHED,
    offers: "nothing",
  },
  limit_reached: {
    keepsWebsite: true,
    message:
      "You've reached today's limit for analyzing websites. Try again tomorrow, or fill in your company profile yourself now.",
    offers: "form",
  },
  not_allowed: {
    keepsWebsite: true,
    message:
      "We can't analyze a website for this organization. You can fill in your company profile yourself.",
    offers: "form",
  },
  not_found: {
    keepsWebsite: true,
    message:
      "We couldn't find this website. Check the address, or fill in your company profile yourself if the site isn't live yet.",
    offers: "form",
  },
  not_public: {
    keepsWebsite: false,
    message:
      "This isn't a public website. Check the address, or fill in your company profile yourself.",
    offers: "form",
  },
  not_ready: {
    keepsWebsite: true,
    message: "Another analysis is still running. Try again in a minute.",
    offers: "form",
  },
  organization_limit: {
    keepsWebsite: false,
    message:
      launchStage === "beta"
        ? "You can have two organizations during the beta. To start another one, delete one of them in its settings."
        : "You can't start another organization yet. Finish setting up the ones you haven't paid for, or delete one of them in its settings.",
    offers: "organizations",
  },
  unread: {
    keepsWebsite: true,
    message:
      "We didn't get a profile from your website. Try again, or fill in your company profile yourself.",
    offers: "form",
  },
};

export function onboardingRefusalOf(err: unknown): OnboardingRefusal | null {
  return err instanceof ApiError ? (refusalsByError.get(err.message) ?? null) : null;
}

export function websiteIssueOf(
  refusal: OnboardingRefusal | null,
  product: Pick<ProductDto, "description" | "status" | "website"> | null,
): WebsiteIssue | null {
  const isUnread =
    product?.status === "needs_description" &&
    product.description === null &&
    product.website !== null;

  return refusal ?? (isUnread ? "unread" : null);
}
