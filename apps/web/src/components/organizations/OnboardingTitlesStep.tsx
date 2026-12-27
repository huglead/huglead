import {
  OnboardingTargetingStep,
  type OnboardingTargetingStepProps,
} from "./OnboardingTargetingStep";
import { TargetTitlesField } from "./targeting/TargetTitlesField";

export function OnboardingTitlesStep(props: Readonly<OnboardingTargetingStepProps>) {
  return (
    <OnboardingTargetingStep
      {...props}
      description="Add their job titles. A few are enough, because we look for similar titles too."
      fields={["targetTitles"]}
      heading="Who buys from you?"
      step="titles"
    >
      <TargetTitlesField targeting={props.targeting} />
    </OnboardingTargetingStep>
  );
}
