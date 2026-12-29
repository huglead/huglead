import { cn, LinkedInLogo, Text } from "@huglead/ui";
import type { LandingPortrait } from "../../content/marketing-copy";
import { LandingAvatar } from "./LandingAvatar";

interface LandingLeadHeaderProps {
  detail: string;
  detailClassName?: string;
  person: string;
  portrait: LandingPortrait;
}

export function LandingLeadHeader({
  detail,
  detailClassName,
  person,
  portrait,
}: Readonly<LandingLeadHeaderProps>) {
  return (
    <div className="flex items-center gap-3 max-[24rem]:gap-2">
      <LandingAvatar className="size-10 landing-tile:size-12" portrait={portrait} />
      <div className="flex min-w-0 grow flex-col gap-px">
        <Text
          className={cn(
            "text-lead/5.75 font-medium tracking-snug landing-tile:text-heading-19/6.5",
          )}
        >
          {person}
        </Text>
        <Text
          className={cn(
            "flex items-center gap-1.75 text-label/5 text-landing-fg-muted",
            detailClassName,
          )}
        >
          <LinkedInLogo className="size-3.75 shrink-0" />
          {detail}
        </Text>
      </div>
    </div>
  );
}
