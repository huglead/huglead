import { cn, ContextDevLogo, Heading, Link, Text } from "@huglead/ui";
import { LANDING_COPY, LANDING_HERO } from "../../content/marketing-copy";
import { brandHeadline } from "../../lib/brand";
import { ConnectMenu } from "./ConnectMenu";
import { LandingDemo } from "./LandingDemo";
import { LandingHeroBackdrop } from "./LandingHeroBackdrop";
import { LandingSignupButton } from "./LandingSignupButton";

interface LandingHeroProps {
  note?: string;
}

const CONTEXT_DEV_URL = "https://context.dev";

export function LandingHero({ note }: Readonly<LandingHeroProps>) {
  return (
    <section className="relative isolate z-1 bg-landing-fog">
      <div
        className={cn(
          "relative flex flex-col items-center px-5 pt-23 pb-56 text-center sm:px-6 sm:pb-70",
          "lg:pt-31",
        )}
      >
        <LandingHeroBackdrop />

        <Link
          className={cn(
            "flex h-9 shrink-0 items-center gap-2 rounded-full bg-glass/50 px-4 text-label/5 font-medium",
            "text-landing-fg-badge inset-ring inset-ring-glass/55",
            "transition-colors duration-200 ease-quick hover:bg-glass hover:text-accent hover:no-underline",
            "focus-visible:bg-glass focus-visible:text-accent focus-visible:outline-2",
            "focus-visible:outline-offset-2 focus-visible:outline-accent",
          )}
          href={CONTEXT_DEV_URL}
          rel="noopener"
          target="_blank"
        >
          {LANDING_COPY.poweredByLabel} <ContextDevLogo className="h-4 w-auto shrink-0" />
          {LANDING_COPY.poweredByName}
        </Link>

        <Heading
          className={cn(
            "mt-4.5 max-w-300 font-landing-light text-landing-hero font-light",
            "tracking-landing-hero text-balance sm:mt-5.5",
          )}
          level={1}
        >
          {brandHeadline}
        </Heading>

        <Text
          className={cn(
            "mt-4 max-w-172 text-base/6 tracking-snug text-balance text-landing-fg-sky",
            "sm:text-lg/6.75 sm:tracking-landing-copy",
          )}
        >
          {LANDING_HERO.description}
        </Text>

        <div className="mt-6 flex w-full flex-col gap-3 sm:w-auto sm:flex-row lg:mt-7">
          <LandingSignupButton label={LANDING_COPY.findLeadsLabel} location="landing_hero" />
          <ConnectMenu className="max-sm:hidden" />
        </div>

        {note === undefined ? null : (
          <Text className="mt-4 text-card/5.75 tracking-landing-ui text-landing-fg-sky">
            {note}
          </Text>
        )}
      </div>

      <div className="relative -mt-48 px-5 sm:-mt-60 sm:px-6">
        <LandingDemo />
      </div>
    </section>
  );
}
