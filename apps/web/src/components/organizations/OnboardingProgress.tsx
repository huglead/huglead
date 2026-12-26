"use client";

import { useEffect, useState } from "react";
import type { OnboardingProgressState } from "../../lib/onboarding-progress";

let lastShare = 0;

interface OnboardingProgressProps {
  progress: OnboardingProgressState;
}

export function OnboardingProgress({
  progress: { count, position },
}: Readonly<OnboardingProgressProps>) {
  const share = position / count;
  // Every step mounts its own bar, which starts where the previous step's bar stood.
  const [shownShare, setShownShare] = useState(() => lastShare);

  useEffect(() => {
    lastShare = share;
    const frame = requestAnimationFrame(() => setShownShare(share));
    return () => cancelAnimationFrame(frame);
  }, [share]);

  return (
    <div
      aria-label="Onboarding progress"
      aria-valuemax={count}
      aria-valuemin={0}
      aria-valuenow={position}
      aria-valuetext={`Step ${position} of ${count}`}
      className="h-full overflow-hidden rounded-full bg-bg"
      role="progressbar"
    >
      <div
        className="h-full rounded-full bg-accent transition-[width] duration-300 ease-arrival"
        style={{ width: `${shownShare * 100}%` }}
      />
    </div>
  );
}
