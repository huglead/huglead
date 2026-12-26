import { GlobeAltIcon } from "@heroicons/react/24/outline";
import type { SignalSource } from "@huglead/shared/dtos";
import { LinkedInLogo, RedditLogo, XLogo } from "@huglead/ui";
import type { ComponentType } from "react";

interface SignalSourceIconProps {
  className?: string;
}

export const signalSourceIcons: Readonly<
  Record<SignalSource, ComponentType<SignalSourceIconProps>>
> = {
  linkedin: LinkedInLogo,
  reddit: RedditLogo,
  web: GlobeAltIcon,
  x: XLogo,
};
