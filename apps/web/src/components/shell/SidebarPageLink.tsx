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
  MegaphoneIcon,
  NewspaperIcon,
  PaperAirplaneIcon,
  PencilSquareIcon,
  ScaleIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import { McpLogo } from "@huglead/ui";
import type { ReactNode, Ref } from "react";
import type { OrganizationPage, OrganizationPageId } from "../../lib/organization-pages";
import { SidebarNavItem } from "./SidebarNavItem";

interface SidebarPageLinkProps {
  href: string;
  isOpen: boolean;
  onNavigate: () => void;
  page: OrganizationPage;
  ref?: Ref<HTMLAnchorElement>;
}

const PAGE_ICONS: Readonly<Record<OrganizationPageId, ReactNode>> = {
  accounts: <AtSymbolIcon className="size-4.5 shrink-0" />,
  billing: <CreditCardIcon className="size-4.5 shrink-0" />,
  campaigns: <MegaphoneIcon className="size-4.5 shrink-0" />,
  competitors: <ScaleIcon className="size-4.5 shrink-0" />,
  freeContent: <PencilSquareIcon className="size-4.5 shrink-0" />,
  goals: <FlagIcon className="size-4.5 shrink-0" />,
  keywords: <HashtagIcon className="size-4.5 shrink-0" />,
  leads: <InboxIcon className="size-4.5 shrink-0" />,
  mcp: <McpLogo className="size-4.5 shrink-0" />,
  members: <UsersIcon className="size-4.5 shrink-0" />,
  messages: <ChatBubbleLeftRightIcon className="size-4.5 shrink-0" />,
  news: <NewspaperIcon className="size-4.5 shrink-0" />,
  organization: <Cog6ToothIcon className="size-4.5 shrink-0" />,
  profile: <BuildingOffice2Icon className="size-4.5 shrink-0" />,
  sending: <PaperAirplaneIcon className="size-4.5 shrink-0" />,
  signals: <BoltIcon className="size-4.5 shrink-0" />,
  targeting: <FunnelIcon className="size-4.5 shrink-0" />,
};

export function SidebarPageLink({
  href,
  isOpen,
  onNavigate,
  page: { id, label },
  ref,
}: Readonly<SidebarPageLinkProps>) {
  return (
    <SidebarNavItem
      href={href}
      icon={PAGE_ICONS[id]}
      label={label}
      onClick={onNavigate}
      ref={ref}
      tone={isOpen ? "active" : "default"}
    />
  );
}
