import { launchStage, routes } from "@huglead/shared/constants";
import type { OrganizationDto, SendingDto } from "@huglead/shared/dtos";
import { canManageOrganization } from "./organization-permissions";

type OrganizationPlanFacts = Pick<OrganizationDto, "accessState" | "onboardingRequired">;

type OrganizationViewer = OrganizationPlanFacts &
  Pick<OrganizationDto, "viewerRole"> & { isSendingOffered?: boolean };

export type OrganizationPageId =
  | "accounts"
  | "billing"
  | "campaigns"
  | "competitors"
  | "connect"
  | "goals"
  | "keywords"
  | "leads"
  | "members"
  | "messages"
  | "organization"
  | "profile"
  | "sending"
  | "signals"
  | "targeting";

interface OrganizationPage {
  canOpen?: (viewer: OrganizationViewer) => boolean;
  href: (organizationSlug: string) => string;
  id: OrganizationPageId;
  isPerCampaign?: boolean;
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
        canOpen: canOpenWithAccess,
        href: routes.organizationHome,
        id: "leads",
        label: "Leads",
      },
      {
        href: routes.organizationConnect,
        id: "connect",
        label: "Connect",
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
        href: routes.organizationGoals,
        id: "goals",
        isPerCampaign: true,
        label: "Goals",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationMessages,
        id: "messages",
        label: "Messages",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationCampaigns,
        id: "campaigns",
        label: "Campaigns",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationTargeting,
        id: "targeting",
        isPerCampaign: true,
        label: "Targeting",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationSignals,
        id: "signals",
        isPerCampaign: true,
        label: "Signals",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationKeywords,
        id: "keywords",
        isPerCampaign: true,
        label: "Keywords",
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
        label: "Organization settings",
      },
      {
        canOpen: canOpenAfterOnboarding,
        href: routes.organizationMembers,
        id: "members",
        label: "Members",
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

export function openPageGroups(viewer: OrganizationViewer): OrganizationPageGroup[] {
  return pageGroups
    .map(({ label, pages }) => ({
      label,
      pages: pages.filter(({ canOpen }) => canOpen?.(viewer) ?? true),
    }))
    .filter(({ pages }) => pages.length > 0);
}
