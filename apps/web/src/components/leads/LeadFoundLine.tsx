"use client";

import { routes } from "@huglead/shared/constants";
import type { LeadCampaignDto, LeadHeadDto } from "@huglead/shared/dtos";
import { ActionHint, cn, Link } from "@huglead/ui";
import { useFittedLocation } from "../../hooks/useFittedLocation";
import { useTruncatedText } from "../../hooks/useTruncatedText";
import { campaignHref } from "../../lib/campaigns";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { HumanDate } from "../HumanDate";

interface LeadFoundLineProps {
  className?: string;
  lead: Pick<LeadHeadDto, "campaign" | "foundAt">;
  location: string | null;
}

interface CampaignLinkProps {
  campaign: LeadCampaignDto;
}

function Dot() {
  return (
    <span aria-hidden="true" className="shrink-0 px-1.5">
      {"\u00b7"}
    </span>
  );
}

function CampaignLink({ campaign: { id, name } }: Readonly<CampaignLinkProps>) {
  const { slug } = useActiveOrganization();
  const { ref, truncated } = useTruncatedText<HTMLAnchorElement>(name);

  return (
    <ActionHint className="flex min-w-0" hint={truncated ? name : null}>
      <Link
        className="truncate rounded-chip font-medium"
        data-truncates=""
        href={campaignHref(routes.organizationGoals(slug), id)}
        ref={ref}
      >
        {name}
      </Link>
    </ActionHint>
  );
}

export function LeadFoundLine({
  className,
  lead: { campaign, foundAt },
  location,
}: Readonly<LeadFoundLineProps>) {
  const { fitted, lineRef, locationRef } = useFittedLocation(location);

  return (
    <div className={cn("flex min-w-0 text-dense/4.75 text-fg-muted", className)} ref={lineRef}>
      <span className="shrink-0">
        <HumanDate format="past" hintPrefix="Found" value={foundAt} />
      </span>
      <Dot />
      {location === null ? null : (
        <>
          <span
            className={cn("flex", fitted === null ? "min-w-0" : "shrink-0")}
            ref={locationRef}
            style={{ maxWidth: fitted?.maxWidth ?? undefined }}
          >
            <ActionHint
              className="flex min-w-0"
              focusable
              hint={fitted?.isCut === true ? location : null}
            >
              <span className="truncate">{fitted?.text ?? location}</span>
            </ActionHint>
          </span>
          <Dot />
        </>
      )}
      <CampaignLink campaign={campaign} />
    </div>
  );
}
