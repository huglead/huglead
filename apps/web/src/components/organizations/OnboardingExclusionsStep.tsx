import {
  OnboardingTargetingStep,
  type OnboardingTargetingStepProps,
} from "./OnboardingTargetingStep";
import { ExclusionsField } from "./targeting/ExclusionsField";

export function OnboardingExclusionsStep(props: Readonly<OnboardingTargetingStepProps>) {
  return (
    <OnboardingTargetingStep
      {...props}
      description="Add companies or words you want to avoid. We skip people and posts that mention them."
      fields={["exclusions"]}
      heading="Who should we skip?"
      step="exclusions"
    >
      <ExclusionsField targeting={props.targeting} />
    </OnboardingTargetingStep>
  );
}
