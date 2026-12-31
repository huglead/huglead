"use client";

import { cn } from "@huglead/ui";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { playVideo } from "../../lib/play-video";

interface LandingDemoFilmProps {
  onFail: () => void;
  onRefuse: () => void;
  playing: boolean;
  src: string;
}

export function LandingDemoFilm({
  onFail,
  onRefuse,
  playing,
  src,
}: Readonly<LandingDemoFilmProps>) {
  const ref = useRef<HTMLVideoElement>(null);
  const [hasPicture, setHasPicture] = useState(false);

  const play = useEffectEvent(async (video: HTMLVideoElement) => {
    if (!(await playVideo(video))) {
      onRefuse();
    }
  });

  useEffect(() => {
    const video = ref.current;

    if (video === null) {
      return;
    }

    if (playing) {
      void play(video);
    } else {
      video.pause();
    }
  }, [playing]);

  return (
    <video
      className={cn("absolute inset-0 size-full object-cover", hasPicture ? "" : "opacity-0")}
      inert
      loop
      muted
      onError={onFail}
      onPlaying={() => setHasPicture(true)}
      playsInline
      preload="auto"
      ref={ref}
      src={src}
    />
  );
}
