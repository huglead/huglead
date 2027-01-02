import { launchStage, routes } from "@huglead/shared/constants";
import type { Metadata } from "next";
import { LandingBetaSections } from "../../components/landing/LandingBetaSections";
import { LandingSections } from "../../components/landing/LandingSections";
import { LandingShell } from "../../components/landing/LandingShell";
import { loadStarCount } from "../../lib/github-stars";
import { canonicalPageMetadata } from "../../lib/site-url";

export const metadata: Metadata = {
  ...canonicalPageMetadata(routes.home),
};

export const revalidate = 3600;

export default async function HomePage() {
  return (
    <LandingShell starCount={await loadStarCount()}>
      {launchStage === "beta" ? <LandingBetaSections /> : <LandingSections />}
    </LandingShell>
  );
}
