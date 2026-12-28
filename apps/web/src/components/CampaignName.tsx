"use client";

import type { CampaignDto } from "@huglead/shared/dtos";
import { ActionHint, cn, Text } from "@huglead/ui";
import { useTruncatedText } from "../hooks/useTruncatedText";

interface CampaignNameProps {
  campaign: Pick<CampaignDto, "name"> | null;
  className?: string;
  id?: string;
  isLoading: boolean;
  skeletonClassName?: string;
}

interface TruncatedNameProps extends Pick<CampaignNameProps, "className" | "id"> {
  name: string;
}

function TruncatedName({ className, id, name }: Readonly<TruncatedNameProps>) {
  const { ref, truncated } = useTruncatedText<HTMLSpanElement>(name);

  return (
    <ActionHint className="flex min-w-0" hint={truncated ? name : null}>
      <span className="flex min-w-0" ref={ref}>
        <Text as="span" className={cn("truncate", className)} data-truncates="" id={id}>
          {name}
        </Text>
      </span>
    </ActionHint>
  );
}

export function CampaignName({
  campaign,
  className,
  id,
  isLoading,
  skeletonClassName,
}: Readonly<CampaignNameProps>) {
  if (campaign !== null) {
    return <TruncatedName className={className} id={id} name={campaign.name} />;
  }

  return isLoading ? (
    <span aria-hidden="true" className={cn("flex items-center", skeletonClassName)}>
      <span className="skeleton h-3.5 w-28 rounded-chip" />
    </span>
  ) : null;
}
