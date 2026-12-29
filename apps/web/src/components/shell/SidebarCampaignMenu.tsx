"use client";

import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import { routes } from "@huglead/shared/constants";
import type { OrganizationDto } from "@huglead/shared/dtos";
import { useId, type Ref } from "react";
import { useChosenCampaign } from "../../hooks/useChosenCampaign";
import { campaignHref, keptCampaignId } from "../../lib/campaigns";
import type { OrganizationPage } from "../../lib/organization-pages";
import { CampaignName } from "../CampaignName";
import { SidebarNavItem } from "./SidebarNavItem";
import { SidebarPageLink } from "./SidebarPageLink";

interface SidebarCampaignMenuProps {
  campaignsLinkRef: Ref<HTMLAnchorElement>;
  onNavigate: () => void;
  organization: Pick<OrganizationDto, "id" | "slug">;
  pages: ReadonlyArray<OrganizationPage>;
  pathname: string;
}

export function SidebarCampaignMenu({
  campaignsLinkRef,
  onNavigate,
  organization: { id, slug },
  pages,
  pathname,
}: Readonly<SidebarCampaignMenuProps>) {
  const nameId = useId();
  const { campaign, isLoading, list, requestedId } = useChosenCampaign(id);
  const campaignId = keptCampaignId(list?.campaigns, requestedId);

  return (
    <>
      <SidebarNavItem
        href={routes.organizationCampaigns(slug)}
        icon={<ArrowLeftIcon className="size-4.5 shrink-0" />}
        label="Campaigns"
        onClick={onNavigate}
        ref={campaignsLinkRef}
      />
      <div
        aria-label={campaign === null ? "Campaign" : undefined}
        aria-labelledby={campaign === null ? undefined : nameId}
        className="flex flex-col gap-0.5"
        role="group"
      >
        <CampaignName
          campaign={campaign}
          className="px-2.5 pb-1 text-sm/4.75 font-semibold text-fg"
          id={nameId}
          isLoading={isLoading}
          skeletonClassName="h-5.75 px-2.5 pb-1"
        />
        {pages.map((page) => {
          const path = page.href(slug);

          return (
            <SidebarPageLink
              href={campaignHref(path, campaignId)}
              isOpen={path === pathname}
              key={page.id}
              onNavigate={onNavigate}
              page={page}
            />
          );
        })}
      </div>
    </>
  );
}
