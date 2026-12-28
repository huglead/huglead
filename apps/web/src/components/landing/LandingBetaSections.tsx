import { LANDING_BETA_FAQ_ANSWERS, LANDING_BETA_NOTE } from "../../content/marketing-copy";
import { LandingBeta } from "./LandingBeta";
import { LandingClosing } from "./LandingClosing";
import { LandingFaq } from "./LandingFaq";
import { LandingFirstLeads } from "./LandingFirstLeads";
import { LandingHero } from "./LandingHero";
import { LandingOutreach } from "./LandingOutreach";
import { LandingScoring } from "./LandingScoring";
import { LandingSignals } from "./LandingSignals";

export function LandingBetaSections() {
  return (
    <>
      <LandingHero note={LANDING_BETA_NOTE} />
      <LandingSignals />
      <LandingFirstLeads />
      <LandingScoring />
      <LandingOutreach />
      <LandingBeta />
      <LandingFaq answers={LANDING_BETA_FAQ_ANSWERS} />
      <LandingClosing />
    </>
  );
}
