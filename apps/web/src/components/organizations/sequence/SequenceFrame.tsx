"use client";

import { ChevronRightIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import type { CampaignDto, SequenceStatus } from "@huglead/shared/dtos";
import { cn, Heading, Link } from "@huglead/ui";
import type { ReactNode } from "react";
import { type HeldChannels, NOTHING_HELD } from "../../../lib/sequences";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { CampaignName } from "../../CampaignName";
import { AppCanvasPage } from "../../shell/AppCanvasPage";
import { SequenceStatusChip } from "./SequenceStatusChip";

interface SequenceFrameProps {
  actions?: ReactNode;
  campaign: CampaignDto | null;
  children: ReactNode;
  held?: HeldChannels;
  isEditing?: boolean;
  isLoading?: boolean;
  notes?: ReactNode;
  status?: SequenceStatus | null;
}

export function SequenceFrame({
  actions = null,
  campaign,
  children,
  held = NOTHING_HELD,
  isEditing = false,
  isLoading = false,
  notes = null,
  status,
}: Readonly<SequenceFrameProps>) {
  const { slug } = useActiveOrganization();

  return (
    <AppCanvasPage
      header={
        <>
          <nav
            aria-label="Breadcrumb"
            className="flex min-w-0 flex-1 items-center gap-1.5 text-sm/5"
          >
            <Link
              className={cn(
                "-my-3 shrink-0 rounded-chip py-3 text-fg-soft hover:text-fg max-sm:hidden",
                "focus-visible:outline-2 focus-visible:outline-accent",
              )}
              href={routes.organizationCampaigns(slug)}
            >
              Campaigns
            </Link>
            <ChevronRightIcon
              aria-hidden="true"
              className="size-3.5 shrink-0 text-fg-soft max-sm:hidden"
            />
            <Heading className="flex min-w-0 text-sm/5 font-medium tracking-body" level={1}>
              <CampaignName
                campaign={campaign}
                className="text-fg"
                isLoading={isLoading}
                skeletonClassName="h-5"
              />
            </Heading>
            {status === undefined ? null : (
              <span className="ml-1 flex shrink-0">
                <SequenceStatusChip held={held} isEditing={isEditing} status={status} />
              </span>
            )}
          </nav>
          {actions}
        </>
      }
    >
      <div className="flex h-full flex-col">
        {notes === null ? null : <div className="shrink-0">{notes}</div>}
        <div className="relative min-h-0 flex-1">{children}</div>
      </div>
    </AppCanvasPage>
  );
}
