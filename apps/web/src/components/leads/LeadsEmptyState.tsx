import {
  AdjustmentsHorizontalIcon,
  ChatBubbleLeftEllipsisIcon,
  FunnelIcon,
  GlobeAltIcon,
  LinkIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  StopCircleIcon,
} from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import type { LeadActivity, SetupIssue } from "@huglead/shared/dtos";
import { Button } from "@huglead/ui";
import type { ComponentProps } from "react";
import { leadLimitCopy } from "../../lib/lead-limit";
import { isNarrowed, shownLeadStatus, type LeadsView } from "../../lib/leads-view";
import { canManageOrganization } from "../../lib/organization-permissions";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { EmptyState } from "../EmptyState";

interface LeadsEmptyStateProps {
  activity: LeadActivity;
  framed: boolean;
  leadLimit: number | null;
  onShowAll: () => void;
  organizationSlug: string;
  setupIssue: SetupIssue | null;
  view: LeadsView;
}

type EmptyStateCopy = Pick<ComponentProps<typeof EmptyState>, "body" | "icon" | "title"> & {
  connect?: string;
};

const EMPTY_COPY: Record<LeadActivity, EmptyStateCopy> = {
  not_described: {
    body: "Connect your assistant and tell it what you sell. Huglead then looks for people who need it.",
    connect: "Connect your assistant",
    icon: LinkIcon,
    title: "No leads yet",
  },
  needs_description: {
    body: "We don't know enough yet about what you sell and who it's for.",
    icon: ChatBubbleLeftEllipsisIcon,
    title: "Tell Huglead more",
  },
  reading_website: {
    body: "This takes a minute or two. Then the first leads show up here.",
    icon: AdjustmentsHorizontalIcon,
    title: "Setting up your searches",
  },
  searching: {
    body: "The first searches are running. People show up here as soon as they are found.",
    icon: MagnifyingGlassIcon,
    title: "Looking for leads",
  },
  watching: {
    body: "Huglead keeps searching. New leads show up here.",
    icon: MagnifyingGlassIcon,
    title: "No new leads",
  },
  paused: {
    body: "No new leads arrive while every campaign is paused.",
    icon: PauseIcon,
    title: "Search paused",
  },
};

const WAITING_FOR_SETUP: EmptyStateCopy = {
  body: "New leads show up here once setup is done.",
  icon: AdjustmentsHorizontalIcon,
  title: "No leads yet",
};

const UNREADABLE_WEBSITE: EmptyStateCopy = {
  body: "It may be offline or block visitors.",
  icon: GlobeAltIcon,
  title: "We couldn't read your website",
};

function DescriptionNeeded({
  framed,
  organizationSlug,
  setupIssue,
}: Readonly<Pick<LeadsEmptyStateProps, "framed" | "organizationSlug" | "setupIssue">>) {
  const { viewerRole } = useActiveOrganization();
  const canManage = canManageOrganization(viewerRole);
  const { body, icon, title } =
    setupIssue === "unreadable_website" ? UNREADABLE_WEBSITE : EMPTY_COPY.needs_description;
  const step = canManage
    ? "Describe your product in the company profile, and the search starts."
    : "An owner or admin can describe your product in the company profile.";

  return (
    <EmptyState
      action={
        canManage ? (
          <Button href={routes.organizationProfile(organizationSlug)}>Open company profile</Button>
        ) : undefined
      }
      body={`${body} ${step}`}
      framed={framed}
      icon={icon}
      title={title}
    />
  );
}

function EveryCampaignPaused({
  framed,
  organizationSlug,
}: Readonly<Pick<LeadsEmptyStateProps, "framed" | "organizationSlug">>) {
  const { viewerRole } = useActiveOrganization();

  return (
    <EmptyState
      {...EMPTY_COPY.paused}
      action={
        canManageOrganization(viewerRole) ? (
          <Button href={routes.organizationCampaigns(organizationSlug)}>Open campaigns</Button>
        ) : undefined
      }
      framed={framed}
    />
  );
}

export function LeadsEmptyState({
  activity,
  framed,
  leadLimit,
  onShowAll,
  organizationSlug,
  setupIssue,
  view,
}: Readonly<LeadsEmptyStateProps>) {
  const status = shownLeadStatus(view);

  if (isNarrowed(view)) {
    return (
      <EmptyState
        action={
          <Button onClick={onShowAll} variant="outline">
            Clear search and filters
          </Button>
        }
        body="Try another word or fewer filters."
        framed={framed}
        icon={MagnifyingGlassIcon}
        title="No leads match"
      />
    );
  }

  if (status !== null) {
    return (
      <EmptyState
        action={
          <Button onClick={onShowAll} variant="outline">
            Show all leads
          </Button>
        }
        body={
          status === "hidden"
            ? "Leads who work at your company or a competitor, don't match your targeting, or have a throwaway or suspended Reddit account move here."
            : "Leads move here as their status changes."
        }
        framed={framed}
        icon={FunnelIcon}
        title={status === "hidden" ? "No hidden leads" : "No leads with this status"}
      />
    );
  }

  if (leadLimit !== null) {
    return (
      <EmptyState
        body={leadLimitCopy(leadLimit).stopped}
        framed={framed}
        icon={StopCircleIcon}
        title="No new leads"
      />
    );
  }

  if (activity === "needs_description") {
    return (
      <DescriptionNeeded
        framed={framed}
        organizationSlug={organizationSlug}
        setupIssue={setupIssue}
      />
    );
  }

  if (activity === "paused") {
    return <EveryCampaignPaused framed={framed} organizationSlug={organizationSlug} />;
  }

  const { connect, ...copy } = setupIssue === "delayed" ? WAITING_FOR_SETUP : EMPTY_COPY[activity];

  return (
    <EmptyState
      {...copy}
      framed={framed}
      action={
        connect === undefined ? undefined : (
          <Button href={routes.organizationMcp(organizationSlug)}>{connect}</Button>
        )
      }
    />
  );
}
