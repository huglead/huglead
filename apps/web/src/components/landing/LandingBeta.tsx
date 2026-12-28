import { Text } from "@huglead/ui";
import { LANDING_BETA, LANDING_BETA_DETAIL, LANDING_COPY } from "../../content/marketing-copy";
import { LandingOffer } from "./LandingOffer";
import { LandingSelfHosting } from "./LandingSelfHosting";
import { LandingSignupButton } from "./LandingSignupButton";

export function LandingBeta() {
  return (
    <LandingOffer copy={LANDING_BETA} footer={<LandingSelfHosting />} id="beta">
      <Text className="mt-4 max-w-80 text-card/5.75 tracking-landing-ui text-pretty text-landing-fg-sky">
        {LANDING_BETA_DETAIL}
      </Text>

      <LandingSignupButton
        className="mt-5 sm:mt-6 sm:self-start"
        label={LANDING_COPY.findLeadsLabel}
        location="landing_beta"
      />
    </LandingOffer>
  );
}
