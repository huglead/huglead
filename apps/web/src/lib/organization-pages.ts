import { launchStage, routes } from "@huglead/shared/constants";
import type { DomainsDto, OrganizationDto, SendingDto, SequencesDto } from "@huglead/shared/dtos";
import { canManageOrganization } from "./organization-permissions";
import { hasPathPrefix } from "./path-prefix";

type OrganizationPlanFacts = Pick<OrganizationDto, "accessState" | "onboardingRequired">;

type OrganizationViewer = OrganizationPlanFacts &
  Pick<OrganizationDto, "viewerRole"> & {
    isDomainsOffered?: boolean;
    isSendingOffered?: boolean;
    isSequenceOffered?: boolean;
  };

export type OrganizationPageId =
  | "accounts"
  | "billing"
  | "campaigns"
  | "competitors"
  | "domains"
  | "freeContent"
  | "goals"
  | "keywords"
  | "leads"
  | "mcp"
  | "members"
  | "messages"
  | "news"
  | "organization"
  | "profile"
  | "sending"
  | "sequence"
  | "signals"
  | "targeting";

export interface OrganizationPage {
  canOpen?: (viewer: OrganizationViewer) => boolean;
  href: (organizationSlug: string) => string;
  id: OrganizationPageId;
  label: string;
}

interface OrganizationPageGroup {
  label: string;
  pages: ReadonlyArray<OrganizationPage>;
}

function canOpenWithAccess({ accessState, viewerRole }: OrganizationViewer): boolean {
  return viewerRole === "owner" || accessState === "normal";
}

function canOpenAfterOnboarding(viewer: OrganizationViewer): boolean {
  return !viewer.onboardingRequired && canOpenWithAccess(viewer);
}

export function hasFullAccess({ accessState, onboardingRequired }: OrganizationPlanFacts): boolean {
  return accessState === "normal" && !onboardingRequired;
}

export function offersSending(
  organization: OrganizationPlanFacts,
  sending: SendingDto | undefined,
): boolean {
  if (hasFullAccess(organization)) {
    return sending !== undefined && sending.status !== "off";
  }

  return sending?.status === "on" && sending.accounts.some(({ id }) => id !== null);
}

export function offersDomains(
  organization: OrganizationPlanFacts,
  domains: DomainsDto | undefined,
): boolean {
  if (hasFullAccess(organization)) {
    return domains !== undefined && domains.status !== "off";
  }

  return domains?.status === "on" && domains.domains.length > 0;
}

export function offersSequence(sequences: SequencesDto | undefined): boolean {
  return sequences?.status === "on";
}

function canOpenBilling(viewer: OrganizationViewer): boolean {
  return (
    launchStage === "paid" &&
    canOpenAfterOnboarding(viewer) &&
    canManageOrganization(viewer.viewerRole)
  );
}

const pageGroups: ReadonlyArray<OrganizationPageGroup> = [
  {
    label: "Home",
    pages: [
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationCampaigns,
        id: "campaigns",
        label: "Campaigns",
      },
      {
        canOpen: canOpenWithAccess,
        href: routes.organizationHome,
        id: "leads",
        label: "Leads",
      },
      {
        canOpen: hasFullAccess,
        href: routes.organizationNews,
        id: "news",
        label: "News",
      },
      {
        canOpen: hasFullAccess,
        href: routes.organizationFreeContent,
        id: "freeContent",
        label: "Social posts",
      },
    ],
  },
  {
    label: "Prospecting",
    pages: [
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationProfile,
        id: "profile",
        label: "Company profile",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationAccounts,
        id: "accounts",
        label: "Social accounts",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationCompetitors,
        id: "competitors",
        label: "Competitors",
      },
    ],
  },
  {
    label: "Organization",
    pages: [
      {
        canOpen: canOpenWithAccess,
        href: routes.organizationSettings,
        id: "organization",
        label: "Settings",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationMembers,
        id: "members",
        label: "Members",
      },
      {
        href: routes.organizationMcp,
        id: "mcp",
        label: "MCP",
      },
      {
        canOpen: ({ isSendingOffered = false }) => isSendingOffered,
        href: routes.organizationSending,
        id: "sending",
        label: "Sending accounts",
      },
      {
        canOpen: ({ isDomainsOffered = false }) => isDomainsOffered,
        href: routes.organizationDomains,
        id: "domains",
        label: "Domains",
      },
      {
        canOpen: canOpenBilling,
        href: routes.organizationBilling,
        id: "billing",
        label: "Billing",
      },
    ],
  },
];

const campaignPages: ReadonlyArray<OrganizationPage> = [
  {
    canOpen: ({ isSequenceOffered = false }) => isSequenceOffered,
    href: routes.organizationSequence,
    id: "sequence",
    label: "Sequence",
  },
  { href: routes.organizationGoals, id: "goals", label: "Goals" },
  { href: routes.organizationMessages, id: "messages", label: "Messages" },
  { href: routes.organizationTargeting, id: "targeting", label: "Targeting" },
  { href: routes.organizationSignals, id: "signals", label: "Signals" },
  { href: routes.organizationKeywords, id: "keywords", label: "Keywords" },
];

export function isCampaignPage(pathname: string): boolean {
  const [, organizationSlug = ""] = pathname.split("/");

  return hasPathPrefix(
    pathname,
    campaignPages.map(({ href }) => href(organizationSlug)),
  );
}

function openPages(
  pages: ReadonlyArray<OrganizationPage>,
  viewer: OrganizationViewer,
): ReadonlyArray<OrganizationPage> {
  return pages.filter(({ canOpen }) => canOpen?.(viewer) ?? true);
}

export function openCampaignPages(viewer: OrganizationViewer): ReadonlyArray<OrganizationPage> {
  return canOpenAfterOnboarding(viewer) ? openPages(campaignPages, viewer) : [];
}

export function openPageGroups(viewer: OrganizationViewer): OrganizationPageGroup[] {
  return pageGroups
    .map(({ label, pages }) => ({ label, pages: openPages(pages, viewer) }))
    .filter(({ pages }) => pages.length > 0);
}
