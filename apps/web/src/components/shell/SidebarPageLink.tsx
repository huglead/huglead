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
  GlobeAltIcon,
  HashtagIcon,
  InboxIcon,
  MegaphoneIcon,
  NewspaperIcon,
  PaperAirplaneIcon,
  PencilSquareIcon,
  QueueListIcon,
  ScaleIcon,
  UsersIcon,
} from "@heroicons/react/24/outline";
import { cn, McpLogo } from "@huglead/ui";
import type { ReactNode, Ref } from "react";
import type { OrganizationPage, OrganizationPageId } from "../../lib/organization-pages";
import { SidebarNavItem } from "./SidebarNavItem";

interface SidebarPageLinkProps {
  draftCount?: number;
  href: string;
  isOpen: boolean;
  onNavigate: () => void;
  page: OrganizationPage;
  ref?: Ref<HTMLAnchorElement>;
}

interface DraftCountProps {
  count: number;
}

const PAGE_ICONS: Readonly<Record<OrganizationPageId, ReactNode>> = {
  accounts: <AtSymbolIcon className="size-4.5 shrink-0" />,
  billing: <CreditCardIcon className="size-4.5 shrink-0" />,
  campaigns: <MegaphoneIcon className="size-4.5 shrink-0" />,
  competitors: <ScaleIcon className="size-4.5 shrink-0" />,
  domains: <GlobeAltIcon className="size-4.5 shrink-0" />,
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
  sequence: <QueueListIcon className="size-4.5 shrink-0" />,
  signals: <BoltIcon className="size-4.5 shrink-0" />,
  targeting: <FunnelIcon className="size-4.5 shrink-0" />,
};

function DraftCount({ count }: Readonly<DraftCountProps>) {
  return (
    <span
      className={cn(
        "ml-auto grid h-5 min-w-5 place-items-center rounded-chip bg-accent-tint px-1.5",
        "text-xs/none font-medium text-accent-ink tabular-nums",
      )}
    >
      <span>
        {count}
        <span className="sr-only">{count === 1 ? " draft" : " drafts"}</span>
      </span>
    </span>
  );
}

export function SidebarPageLink({
  draftCount = 0,
  href,
  isOpen,
  onNavigate,
  page: { id, label },
  ref,
}: Readonly<SidebarPageLinkProps>) {
  return (
    <SidebarNavItem
      badge={draftCount > 0 ? <DraftCount count={draftCount} /> : null}
      href={href}
      icon={PAGE_ICONS[id]}
      label={label}
      onClick={onNavigate}
      ref={ref}
      tone={isOpen ? "active" : "default"}
    />
  );
}
