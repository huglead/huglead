import { cn, Heading, Text } from "@huglead/ui";
import { LANDING_HERO } from "../../content/marketing-copy";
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
        "relative isolate z-1 flex min-h-svh flex-col items-center overflow-x-clip",
        "bg-landing-scene-low to-auth-bare",
        "px-5 pt-[clamp(6.5rem,21svh,17rem)] pb-28 text-center sm:px-6",
      )}
    >
      <LandingHeroBackdrop />
      <Heading
        className={cn(
          "max-w-170 font-landing-light text-landing-hero font-light tracking-landing-hero",
          "text-balance text-white",
        )}
        level={1}
      >
        {brandHeadline}
      </Heading>
      <Text
        className={cn(
          "mt-4 max-w-130 text-base/6 tracking-snug text-balance text-white",
          "sm:landing-shade-copy sm:text-lg/6.75",
        )}
      >
        {LANDING_HERO.description}
      </Text>
      <LandingWebsiteForm note={note}>
        <ConnectMenu className="shrink-0 max-sm:hidden" surface="scene" />
      </LandingWebsiteForm>
    </section>
  );
}
