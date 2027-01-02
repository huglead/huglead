import { routes } from "@huglead/shared/constants";
import type { Metadata } from "next";
import { LandingSections } from "../../../components/landing/LandingSections";
import { LandingShell } from "../../../components/landing/LandingShell";
import { loadStarCount } from "../../../lib/github-stars";
import { canonicalPageMetadata } from "../../../lib/site-url";

export const metadata: Metadata = {
  ...canonicalPageMetadata(routes.homeOld),
  robots: { follow: false, index: false },
};

export const revalidate = 3600;

export default async function HomeOldPage() {
  return (
    <LandingShell starCount={await loadStarCount()}>
      <LandingSections />
    </LandingShell>
  );
}
