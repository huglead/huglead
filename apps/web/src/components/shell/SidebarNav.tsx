"use client";

import type { OrganizationDto } from "@huglead/shared/dtos";
import { Text } from "@huglead/ui";
import { usePathname } from "next/navigation";
import { useId, type ReactNode, type Ref } from "react";
import { useKeepElementFocus } from "../../hooks/useKeepElementFocus";
import { isCampaignPage, openCampaignPages, openPageGroups } from "../../lib/organization-pages";
import { SidebarCampaignMenu } from "./SidebarCampaignMenu";
import { SidebarPageLink } from "./SidebarPageLink";

interface SidebarNavProps {
  activeOrganization: OrganizationDto;
  draftCount: number;
  isContentOffered: boolean;
  isSendingOffered: boolean;
  isSequenceOffered: boolean;
  onNavigate: () => void;
  ref: Ref<HTMLElement>;
}

interface SidebarNavGroupProps {
  children: ReactNode;
  label: string;
}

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
  draftCount,
  isContentOffered,
  isSendingOffered,
  isSequenceOffered,
  onNavigate,
  ref,
}: Readonly<SidebarNavProps>) {
  const pathname = usePathname();
  const campaignsLinkRef = useKeepElementFocus<HTMLAnchorElement>();
  const viewer = { ...activeOrganization, isContentOffered, isSendingOffered, isSequenceOffered };
  const campaignPages = isCampaignPage(pathname) ? openCampaignPages(viewer) : [];

  return (
    <nav aria-label="Sidebar" className="flex flex-col gap-3.5" ref={ref}>
      {campaignPages.length > 0 ? (
        <SidebarCampaignMenu
          campaignsLinkRef={campaignsLinkRef}
          onNavigate={onNavigate}
          organization={activeOrganization}
          pages={campaignPages}
          pathname={pathname}
        />
      ) : (
        openPageGroups(viewer).map(({ label, pages }) => (
          <SidebarNavGroup key={label} label={label}>
            {pages.map((page) => {
              const path = page.href(activeOrganization.slug);

              return (
                <SidebarPageLink
                  draftCount={page.id === "freeContent" ? draftCount : 0}
                  href={path}
                  isOpen={path === pathname}
                  key={page.id}
                  onNavigate={onNavigate}
                  page={page}
                  ref={page.id === "campaigns" ? campaignsLinkRef : undefined}
                />
              );
            })}
          </SidebarNavGroup>
        ))
      )}
    </nav>
  );
}
