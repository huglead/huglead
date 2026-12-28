"use client";

import {
  AtSymbolIcon,
  BoltIcon,
  BuildingOffice2Icon,
  ChatBubbleLeftRightIcon,
  Cog6ToothIcon,
  CreditCardIcon,
  FlagIcon,
  FunnelIcon,
  HashtagIcon,
  InboxIcon,
  LinkIcon,
  MegaphoneIcon,
  PaperAirplaneIcon,
  ScaleIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import type { OrganizationDto } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import { usePathname } from "next/navigation";
import { useId, type ReactNode, type Ref } from "react";
import { useRequestedCampaignId } from "../../hooks/useRequestedCampaignId";
import { campaignHref } from "../../lib/campaigns";
import { openPageGroups, type OrganizationPageId } from "../../lib/organization-pages";
import { SidebarNavItem } from "./SidebarNavItem";

interface SidebarNavProps {
  activeOrganization: OrganizationDto;
  isSendingOffered: boolean;
  onNavigate: () => void;
  ref: Ref<HTMLElement>;
}

interface SidebarNavGroupProps {
  children: ReactNode;
  label: string;
}

const PAGE_ICONS: Readonly<Record<OrganizationPageId, ReactNode>> = {
  accounts: <AtSymbolIcon className="size-4.5 shrink-0" />,
  billing: <CreditCardIcon className="size-4.5 shrink-0" />,
  campaigns: <MegaphoneIcon className="size-4.5 shrink-0" />,
  competitors: <ScaleIcon className="size-4.5 shrink-0" />,
  connect: <LinkIcon className="size-4.5 shrink-0" />,
  goals: <FlagIcon className="size-4.5 shrink-0" />,
  keywords: <HashtagIcon className="size-4.5 shrink-0" />,
  leads: <InboxIcon className="size-4.5 shrink-0" />,
  members: <UsersIcon className="size-4.5 shrink-0" />,
  messages: <ChatBubbleLeftRightIcon className="size-4.5 shrink-0" />,
  organization: <Cog6ToothIcon className="size-4.5 shrink-0" />,
  profile: <BuildingOffice2Icon className="size-4.5 shrink-0" />,
  sending: <PaperAirplaneIcon className="size-4.5 shrink-0" />,
  signals: <BoltIcon className="size-4.5 shrink-0" />,
  targeting: <FunnelIcon className="size-4.5 shrink-0" />,
};

function SidebarNavGroup({ children, label }: Readonly<SidebarNavGroupProps>) {
  const labelId = useId();

  return (
    <div aria-labelledby={labelId} className="flex flex-col gap-0.5" role="group">
      <Text
        as="span"
        className="px-2.5 pb-1 text-dense/4.75 font-medium text-sidebar-muted"
        id={labelId}
      >
        {label}
      </Text>
      {children}
    </div>
  );
}

export function SidebarNav({
  activeOrganization,
  isSendingOffered,
  onNavigate,
  ref,
}: Readonly<SidebarNavProps>) {
  const pathname = usePathname();
  const requestedCampaignId = useRequestedCampaignId();
  const pageGroups = openPageGroups({ ...activeOrganization, isSendingOffered });
  const openPage = pageGroups
    .flatMap(({ pages }) => pages)
    .find(({ href }) => href(activeOrganization.slug) === pathname);
  const keptCampaignId = openPage?.isPerCampaign === true ? requestedCampaignId : null;

  return (
    <nav aria-label="Sidebar" className="flex flex-col gap-3.5" ref={ref}>
      {pageGroups.map(({ label, pages }) => (
        <SidebarNavGroup key={label} label={label}>
          {pages.map((page) => {
            const path = page.href(activeOrganization.slug);

            return (
              <SidebarNavItem
                href={page.isPerCampaign === true ? campaignHref(path, keptCampaignId) : path}
                icon={PAGE_ICONS[page.id]}
                key={page.id}
                label={page.label}
                onClick={onNavigate}
                tone={page === openPage ? "active" : "default"}
              />
            );
          })}
        </SidebarNavGroup>
      ))}
    </nav>
  );
}
