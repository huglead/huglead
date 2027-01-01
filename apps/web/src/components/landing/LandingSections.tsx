import { LANDING_FAQ_ANSWERS } from "../../content/marketing-copy";
import { LandingClosing } from "./LandingClosing";
import { LandingDemo } from "./LandingDemo";
import { LandingFaq } from "./LandingFaq";
import { LandingFirstLeads } from "./LandingFirstLeads";
import { LandingHero } from "./LandingHero";
import { LandingOutreach } from "./LandingOutreach";
import { LandingPricing } from "./LandingPricing";
import { LandingScoring } from "./LandingScoring";
import { LandingSignals } from "./LandingSignals";

export function LandingSections() {
  return (
    <>
      <LandingHero />
      <LandingDemo />
      <LandingSignals />
      <LandingFirstLeads />
      <LandingScoring />
      <LandingOutreach />
      <LandingPricing />
      <LandingFaq answers={LANDING_FAQ_ANSWERS} />
      <LandingClosing />
    </>
  );
}
