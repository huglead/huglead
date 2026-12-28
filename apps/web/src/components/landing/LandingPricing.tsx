import { routes } from "@huglead/shared/constants";
import { cn, Link, Text } from "@huglead/ui";
import { LANDING_PRICING, PRICING_REFUND, PRICING_TERMS } from "../../content/marketing-copy";
import { LandingOffer } from "./LandingOffer";
import { LandingSignupButton } from "./LandingSignupButton";

export function LandingPricing() {
  return (
    <LandingOffer copy={LANDING_PRICING} id="price">
      <LandingSignupButton className="mt-6 sm:mt-8 sm:self-start" location="landing_pricing" />

      <Text
        className={cn(
          "mt-5 text-card/5.75 tracking-landing-ui text-landing-fg-sky",
          "max-[24rem]:text-pretty",
        )}
      >
        {PRICING_TERMS}
        <br />
        <Link
          className={cn(
            "rounded-sm text-inherit focus-visible:outline-3 focus-visible:outline-offset-2",
            "focus-visible:outline-landing-focus",
          )}
          href={routes.refunds}
        >
          {PRICING_REFUND}
        </Link>
      </Text>
    </LandingOffer>
  );
}
