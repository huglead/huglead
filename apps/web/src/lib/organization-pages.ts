import { launchStage, routes } from "@huglead/shared/constants";
import type { ContentDto, OrganizationDto, SendingDto } from "@huglead/shared/dtos";
import { canManageOrganization } from "./organization-permissions";
import { hasPathPrefix } from "./path-prefix";

type OrganizationPlanFacts = Pick<OrganizationDto, "accessState" | "onboardingRequired">;

type OrganizationViewer = OrganizationPlanFacts &
  Pick<OrganizationDto, "viewerRole"> & {
    isContentOffered?: boolean;
    isSendingOffered?: boolean;
  };

export type OrganizationPageId =
  | "accounts"
  | "billing"
  | "campaigns"
  | "competitors"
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

export function mayUseSending({ accessState, onboardingRequired }: OrganizationPlanFacts): boolean {
  return accessState === "normal" && !onboardingRequired;
}

export function offersSending(
  organization: OrganizationPlanFacts,
  sending: SendingDto | undefined,
): boolean {
  if (mayUseSending(organization)) {
    return sending !== undefined && sending.status !== "off";
  }

  return sending?.status === "on" && sending.accounts.some(({ id }) => id !== null);
}

export function offersContent(
  organization: OrganizationPlanFacts,
  content: ContentDto | undefined,
): boolean {
  return mayUseSending(organization) && content?.status === "on";
}

function canOpenContent({ isContentOffered = false }: OrganizationViewer): boolean {
  return isContentOffered;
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
        canOpen: canOpenContent,
        href: routes.organizationNews,
        id: "news",
        label: "News",
      },
      {
        canOpen: canOpenContent,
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
        canOpen: canOpenBilling,
        href: routes.organizationBilling,
        id: "billing",
        label: "Billing",
      },
    ],
  },
];

const campaignPages: ReadonlyArray<OrganizationPage> = [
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

export function openCampaignPages(viewer: OrganizationViewer): ReadonlyArray<OrganizationPage> {
  return canOpenAfterOnboarding(viewer) ? campaignPages : [];
}

export function openPageGroups(viewer: OrganizationViewer): OrganizationPageGroup[] {
  return pageGroups
    .map(({ label, pages }) => ({
      label,
      pages: pages.filter(({ canOpen }) => canOpen?.(viewer) ?? true),
    }))
    .filter(({ pages }) => pages.length > 0);
}
