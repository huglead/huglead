import {
  OnboardingTargetingStep,
  type OnboardingTargetingStepProps,
} from "./OnboardingTargetingStep";
import { CompetitorsField } from "./targeting/CompetitorsField";

export function OnboardingCompetitorsStep(props: Readonly<OnboardingTargetingStepProps>) {
  const { organizationId, product, targeting } = props;

  return (
    <OnboardingTargetingStep
      {...props}
      description="Add companies your buyers might choose instead of you. We look for people who follow them or react to their posts on social media."
      fields={["competitors"]}
      heading="Who are your competitors?"
      step="competitors"
    >
      <CompetitorsField organizationId={organizationId} product={product} targeting={targeting} />
    </OnboardingTargetingStep>
  );
}
