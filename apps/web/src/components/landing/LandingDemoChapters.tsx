import { Button } from "@huglead/ui";
import { LANDING_DEMO } from "../../content/marketing-copy";
import { filmChapterAt, filmChapterShare } from "../../lib/film-chapters";
import { LANDING_DEMO_CHAPTERS, LANDING_DEMO_SECONDS } from "./landing-demo-files";

interface LandingDemoChaptersProps {
  onChoose: (start: number) => void;
  seconds: number | undefined;
}

const STARTS = LANDING_DEMO_CHAPTERS.map(({ start }) => start);

export function LandingDemoChapters({ onChoose, seconds }: Readonly<LandingDemoChaptersProps>) {
  const current = seconds === undefined ? undefined : filmChapterAt(STARTS, seconds);

  return (
    <ol
      aria-label={LANDING_DEMO.chaptersLabel}
      className="mt-7 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4 sm:gap-x-6"
    >
      {LANDING_DEMO_CHAPTERS.map(({ name, start }, index) => {
        const share = filmChapterShare(
          start,
          STARTS[index + 1] ?? LANDING_DEMO_SECONDS,
          seconds ?? 0,
        );

        return (
          <li key={start}>
            <Button
              aria-current={index === current}
              className="w-full"
              color="neutral"
              onClick={() => onChoose(start)}
              size="marketing-chapter"
              variant="marketing-plain"
            >
              <span className="h-0.5 overflow-clip rounded-full bg-landing-line">
                <span
                  className="block size-full origin-left bg-accent-fill duration-250 ease-linear motion-safe:transition-[scale]"
                  style={{ scale: `${share} 1` }}
                />
              </span>
              {name}
            </Button>
          </li>
        );
      })}
    </ol>
  );
}
