import { LANDING_BETA_FAQ_ANSWERS, LANDING_HERO } from "../../content/marketing-copy";
import { LandingBeta } from "./LandingBeta";
import { LandingClosing } from "./LandingClosing";
import { LandingDemo } from "./LandingDemo";
import { LandingFaq } from "./LandingFaq";
import { LandingFirstLeads } from "./LandingFirstLeads";
import { LandingHero } from "./LandingHero";
import { LandingOutreach } from "./LandingOutreach";
import { LandingScoring } from "./LandingScoring";
import { LandingSignals } from "./LandingSignals";

export function LandingBetaSections() {
  return (
    <>
      <LandingHero note={LANDING_HERO.freeNote} />
      <LandingDemo />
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
