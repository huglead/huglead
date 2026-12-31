import { cn, Heading } from "@huglead/ui";
import { brandHeadline } from "../../lib/brand";
import { ConnectMenu } from "./ConnectMenu";
import { LandingHeroBackdrop } from "./LandingHeroBackdrop";
import { LandingWebsiteForm } from "./LandingWebsiteForm";

interface LandingHeroProps {
  note?: string;
}

export function LandingHero({ note }: Readonly<LandingHeroProps>) {
  return (
    <section
      className={cn(
        "relative isolate z-1 flex min-h-svh flex-col items-center justify-center bg-landing-fog",
        "to-auth-bare px-5 pt-18 pb-32 text-center sm:px-6",
      )}
    >
      <LandingHeroBackdrop />
      <Heading className="sr-only" level={1}>
        {brandHeadline}
      </Heading>
      <LandingWebsiteForm note={note}>
        <ConnectMenu className="max-sm:hidden" surface="sky" />
      </LandingWebsiteForm>
    </section>
  );
}
