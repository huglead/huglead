"use client";

import { PauseIcon, PlayIcon } from "@heroicons/react/16/solid";
import { ButtonIcon, cn } from "@huglead/ui";
import { useRef, useState } from "react";
import { LANDING_DEMO } from "../../content/marketing-copy";
import { useDemoFilm } from "../../hooks/useDemoFilm";
import { useInViewport } from "../../hooks/useInViewport";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useSavesData } from "../../hooks/useSavesData";
import { LANDING_DEMO_CUTS } from "./landing-demo-files";
import { UNDER_SM } from "./landing-media";
import { LandingDemoChapters } from "./LandingDemoChapters";
import { type FilmJump, LandingDemoFilm } from "./LandingDemoFilm";
import { LandingDemoPicture } from "./LandingDemoPicture";
import { LandingReveal } from "./LandingReveal";

export function LandingDemo() {
  const frameRef = useRef<HTMLDivElement>(null);
  const { drop, hasFilm, pause, toggle, wantsFilm } = useDemoFilm(frameRef);
  const [jump, setJump] = useState<FilmJump>();
  const [seconds, setSeconds] = useState(0);
  const isInView = useInViewport(frameRef);
  const isPhone = useMediaQuery(UNDER_SM);
  const savesData = useSavesData();
  const src = LANDING_DEMO_CUTS[isPhone ? "phone" : "desktop"].video;

  const playFrom = (start: number) => {
    setJump({ seconds: start });
    setSeconds(start);

    if (!wantsFilm) {
      toggle();
    }
  };

  return (
    <section className="bg-landing-fog px-5 pt-20 pb-10 sm:px-6">
      <LandingReveal className="mx-auto max-w-300">
        <div
          className={cn(
            "reveal-waiting:translate-y-6 reveal-shown:transition-[translate]",
            "reveal-shown:duration-500 reveal-shown:ease-arrival",
          )}
        >
          <div
            className={cn(
              "relative aspect-4/5 w-full overflow-clip rounded-landing-panel bg-landing-sky",
              "shadow-landing-price sm:aspect-video landing-tile:rounded-landing-tile",
            )}
            ref={frameRef}
          >
            <div aria-label={LANDING_DEMO.label} className="absolute inset-0" role="img">
              <LandingDemoPicture opening={savesData ? "still" : "poster"} />
              {hasFilm ? (
                <LandingDemoFilm
                  jump={jump}
                  key={src}
                  onFail={drop}
                  onRefuse={pause}
                  onTime={setSeconds}
                  playing={wantsFilm && isInView}
                  src={src}
                />
              ) : null}
            </div>
            {hasFilm || !wantsFilm ? (
              <ButtonIcon
                aria-label={wantsFilm ? LANDING_DEMO.pauseLabel : LANDING_DEMO.playLabel}
                className="absolute right-3 bottom-3 sm:right-4 sm:bottom-4"
                onClick={toggle}
                shape="round"
                size="base"
                variant="elevated"
              >
                {wantsFilm ? <PauseIcon /> : <PlayIcon />}
              </ButtonIcon>
            ) : null}
          </div>

          <LandingDemoChapters onChoose={playFrom} seconds={hasFilm ? seconds : undefined} />
        </div>
      </LandingReveal>
    </section>
  );
}
