import type { ContentNetwork } from "@huglead/shared/dtos";
import { InstagramLogo, LinkedInLogo, XLogo } from "@huglead/ui";
import type { ComponentType } from "react";

const LOGOS: Readonly<Record<ContentNetwork, ComponentType<{ className?: string }>>> = {
  instagram: InstagramLogo,
  linkedin: LinkedInLogo,
  x: XLogo,
};

interface ContentNetworkLogoProps {
  className: string;
  network: ContentNetwork;
}

export function ContentNetworkLogo({ className, network }: Readonly<ContentNetworkLogoProps>) {
  const Logo = LOGOS[network];

  return <Logo className={className} />;
}
