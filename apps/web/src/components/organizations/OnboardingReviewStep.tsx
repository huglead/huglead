import {
  BoltIcon,
  BriefcaseIcon,
  BuildingOffice2Icon,
  FlagIcon,
  HashtagIcon,
  MapPinIcon,
  NoSymbolIcon,
  TagIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import { launchStage } from "@huglead/shared/constants";
import type { ProductDto } from "@huglead/shared/dtos";
import { hasPreview } from "../../lib/onboarding-steps";
import { targetingFields } from "../../lib/targeting-draft";
import { targetingSummary } from "../../lib/targeting-summary";
import {
  OnboardingTargetingStep,
  type OnboardingTargetingStepProps,
} from "./OnboardingTargetingStep";
import { CompetitorsField } from "./targeting/CompetitorsField";
import { ExclusionsField } from "./targeting/ExclusionsField";
import { KeywordsField } from "./targeting/KeywordsField";
import { ReviewRow } from "./targeting/ReviewRow";
import { SignalsField } from "./targeting/SignalsField";
import { TargetCompanySizesField } from "./targeting/TargetCompanySizesField";
import { TargetCompanyTypesField } from "./targeting/TargetCompanyTypesField";
import { TargetIndustriesField } from "./targeting/TargetIndustriesField";
import { TargetLocationsField } from "./targeting/TargetLocationsField";
import { TargetTitlesField } from "./targeting/TargetTitlesField";

interface OnboardingReviewStepProps extends OnboardingTargetingStepProps {
  isStarting: boolean;
  problem: string | null;
}

function submitLabelOf(product: ProductDto | null): string {
  if (launchStage === "beta") {
    return "Find my leads";
  }

  return hasPreview(product) ? "Confirm and continue" : "Confirm and preview leads";
}

export function OnboardingReviewStep({
  isStarting,
  ...props
}: Readonly<OnboardingReviewStepProps>) {
  const { ideas, organizationId, product, targeting } = props;
  const { problemOf, values } = targeting;

  return (
    <OnboardingTargetingStep
      {...props}
      description="We search with the choices below. Open a row to change it."
      fields={targetingFields}
      heading="Check who we'll look for"
      pendingLabel={isStarting ? "Starting\u2026" : null}
      step="review"
      submitLabel={submitLabelOf(product)}
    >
      <ul className="-mx-2.5 -my-1.5 flex flex-col divide-y divide-border">
        <ReviewRow
          icon={BriefcaseIcon}
          name="Job titles"
          problem={problemOf("targetTitles")}
          summary={targetingSummary(values, "targetTitles")}
        >
          <TargetTitlesField targeting={targeting} />
        </ReviewRow>
        <ReviewRow
          icon={BuildingOffice2Icon}
          name="Industries"
          summary={targetingSummary(values, "targetIndustries")}
        >
          <TargetIndustriesField targeting={targeting} />
        </ReviewRow>
        <ReviewRow
          icon={MapPinIcon}
          name="Locations"
          problem={problemOf("targetLocations")}
          summary={targetingSummary(values, "targetLocations")}
        >
          <TargetLocationsField targeting={targeting} />
        </ReviewRow>
        <ReviewRow
          icon={TagIcon}
          name="Company types"
          summary={targetingSummary(values, "targetCompanyTypes")}
        >
          <TargetCompanyTypesField targeting={targeting} />
        </ReviewRow>
        <ReviewRow
          icon={UsersIcon}
          name="Company sizes"
          summary={targetingSummary(values, "targetCompanySizes")}
        >
          <TargetCompanySizesField targeting={targeting} />
        </ReviewRow>
        <ReviewRow
          icon={NoSymbolIcon}
          name="Skipped"
          problem={problemOf("exclusions")}
          summary={targetingSummary(values, "exclusions")}
        >
          <ExclusionsField targeting={targeting} />
        </ReviewRow>
        <ReviewRow
          icon={BoltIcon}
          name="Signals"
          summary={targetingSummary(values, "trackedEvents")}
        >
          <SignalsField targeting={targeting} />
        </ReviewRow>
        <ReviewRow
          icon={HashtagIcon}
          name="Keywords"
          problem={problemOf("keywords")}
          summary={targetingSummary(values, "keywords")}
        >
          <KeywordsField ideas={ideas} product={product} targeting={targeting} />
        </ReviewRow>
        <ReviewRow
          icon={FlagIcon}
          name="Competitors"
          summary={targetingSummary(values, "competitors")}
        >
          <CompetitorsField
            organizationId={organizationId}
            product={product}
            targeting={targeting}
          />
        </ReviewRow>
      </ul>
    </OnboardingTargetingStep>
  );
}
