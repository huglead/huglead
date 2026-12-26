import {
  OnboardingTargetingStep,
  type OnboardingTargetingStepProps,
} from "./OnboardingTargetingStep";
import { TargetCompanySizesField } from "./targeting/TargetCompanySizesField";
import { TargetCompanyTypesField } from "./targeting/TargetCompanyTypesField";
import { TargetIndustriesField } from "./targeting/TargetIndustriesField";
import { TargetLocationsField } from "./targeting/TargetLocationsField";

export function OnboardingCompaniesStep(props: Readonly<OnboardingTargetingStepProps>) {
  const { targeting } = props;

  return (
    <OnboardingTargetingStep
      {...props}
      description="Choose their industries, locations, types and sizes. Leave a group on All if it doesn't matter."
      fields={["targetIndustries", "targetLocations", "targetCompanyTypes", "targetCompanySizes"]}
      heading="Which companies do you sell to?"
      step="companies"
    >
      <TargetIndustriesField targeting={targeting} />
      <TargetLocationsField targeting={targeting} />
      <TargetCompanyTypesField targeting={targeting} />
      <TargetCompanySizesField targeting={targeting} />
    </OnboardingTargetingStep>
  );
}
