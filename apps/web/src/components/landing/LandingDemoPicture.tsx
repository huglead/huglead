import { Fragment } from "react";
import { LANDING_DEMO_CUTS, type LandingDemoCut } from "./landing-demo-files";
import { REDUCED_MOTION, UNDER_SM } from "./landing-media";

type LandingDemoOpening = "poster" | "still";

interface LandingDemoPictureProps {
  opening: LandingDemoOpening;
}

interface LandingDemoSource {
  cut: LandingDemoCut;
  media: string;
  shows: LandingDemoOpening;
}

export function LandingDemoPicture({ opening }: Readonly<LandingDemoPictureProps>) {
  const { desktop, phone } = LANDING_DEMO_CUTS;
  const sources: LandingDemoSource[] = [
    { cut: phone, media: `${UNDER_SM} and ${REDUCED_MOTION}`, shows: "still" },
    { cut: desktop, media: REDUCED_MOTION, shows: "still" },
    { cut: phone, media: UNDER_SM, shows: opening },
  ];

  return (
    <picture>
      {sources.map(({ cut, media, shows }) => (
        <Fragment key={media}>
          <source
            height={cut.height}
            media={media}
            srcSet={cut[shows].avif}
            type="image/avif"
            width={cut.width}
          />
          <source height={cut.height} media={media} srcSet={cut[shows].jpeg} width={cut.width} />
        </Fragment>
      ))}
      <source srcSet={desktop[opening].avif} type="image/avif" />
      <img
        alt=""
        className="absolute inset-0 size-full object-cover"
        decoding="async"
        fetchPriority="low"
        height={desktop.height}
        src={desktop[opening].jpeg}
        width={desktop.width}
      />
    </picture>
  );
}
