import { cn } from "@huglead/ui";
import { HERO_PHOTO } from "./landing-photos";
import { LandingNightfall } from "./LandingNightfall";
import { LandingPhoto } from "./LandingPhoto";

const glowClassName = cn(
  "absolute top-[calc(var(--ridge)-21%)] left-1/2 h-[37%] w-full -translate-x-1/2",
  "sm:top-[calc(var(--ridge)-26%)]",
  "bg-linear-to-b from-transparent via-52% to-transparent",
  "mask-[linear-gradient(90deg,transparent,black_85%)] sm:w-[max(1440px,100%)]",
  "sm:mask-[linear-gradient(90deg,transparent_12%,black_78%)]",
);

export function LandingHeroBackdrop() {
  return (
    <div
      className={cn(
        "absolute inset-0 -z-1 overflow-clip to-auth-day",
        "[--photo:max(119.4vw,100%)] [--ridge:max(50%+11rem,81%)]",
        "sm:[--photo:max(66.7vw,100%)] sm:[--ridge:max(50%+8.75rem,88%-5.5rem)]",
      )}
    >
      <LandingNightfall className="bg-linear-to-b from-landing-sky-top to-landing-sky to-40%">
        <div
          className={cn(
            "absolute top-[calc(var(--ridge)-var(--photo)*0.49)] left-1/2 h-(--photo)",
            "aspect-640/764 -translate-x-1/2 mask-[linear-gradient(transparent_5%,black_40%)]",
            "sm:aspect-3/2",
          )}
        >
          <LandingPhoto alt="" photo={HERO_PHOTO} priority />
        </div>
      </LandingNightfall>
      <div className={cn(glowClassName, "via-landing-peach/55 mix-blend-multiply")} />
      <div className={cn(glowClassName, "via-landing-afterglow")} />
      <div className="absolute inset-x-0 top-[calc(100%-210px)] h-60 bg-linear-to-b from-transparent via-landing-fog/55 via-[112px] to-landing-fog to-[201px] motion-safe:animate-landing-fog sm:top-[calc(100%-200px)] sm:via-[109px] sm:to-[196px]" />
    </div>
  );
}
