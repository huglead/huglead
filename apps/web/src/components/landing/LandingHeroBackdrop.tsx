import { cn } from "@huglead/ui";
import { DARK_SYSTEM_QUERY } from "../../lib/theme";
import darkLandscape from "../living-range/assets/dark-dawn-landscape.avif";
import darkPortrait from "../living-range/assets/dark-dawn-portrait.avif";
import lightLandscape from "../living-range/assets/light-gold-landscape.avif";
import lightPortrait from "../living-range/assets/light-gold-portrait.avif";
import { washProperties } from "../living-range/wash";

const portraitQueries = ["(aspect-ratio < 5/4)", "(width < 694.5px) and (height < 434px)"];

const scrimClassName = cn(
  "absolute inset-0 bg-radial-[44rem_20rem_at_50%_min(42%,37rem)] from-scene-shade/55 to-transparent",
);

const sources = [
  {
    media: portraitQueries.map((query) => `${DARK_SYSTEM_QUERY} and ${query}`).join(", "),
    still: darkPortrait,
  },
  { media: DARK_SYSTEM_QUERY, still: darkLandscape },
  { media: portraitQueries.join(", "), still: lightPortrait },
];

export function LandingHeroBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="absolute top-0 left-0 -z-1 h-[min(100%,100lvh)] w-screen overflow-clip to-auth-day"
    >
      <picture
        className="landing-scene scene-wash"
        style={washProperties([
          { name: "gold", theme: "light" },
          { name: "dawn", theme: "dark" },
        ])}
      >
        {sources.map(({ media, still }) => (
          <source
            height={still.height}
            key={media}
            media={media}
            srcSet={still.src}
            type="image/avif"
            width={still.width}
          />
        ))}
        <img
          alt=""
          decoding="async"
          fetchPriority="high"
          height={lightLandscape.height}
          loading="eager"
          src={lightLandscape.src}
          width={lightLandscape.width}
        />
      </picture>
      <div className={scrimClassName} />
      <div className="absolute inset-x-0 bottom-0 h-52 bg-linear-to-b from-transparent to-landing-scene-low" />
    </div>
  );
}
