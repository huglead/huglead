import { EnvelopeIcon } from "@heroicons/react/24/outline";
import type { SendingAccountKind } from "@huglead/shared/dtos";
import { cn, LinkedInLogo } from "@huglead/ui";

interface ChannelIconProps {
  channel: SendingAccountKind;
  className: string;
}

export function ChannelIcon({ channel, className }: Readonly<ChannelIconProps>) {
  const Icon = channel === "linkedin" ? LinkedInLogo : EnvelopeIcon;

  return <Icon className={cn("shrink-0", className)} />;
}
