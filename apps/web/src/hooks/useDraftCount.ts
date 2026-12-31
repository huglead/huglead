"use client";

import type { OrganizationDto } from "@huglead/shared/dtos";
import { hasFullAccess } from "../lib/organization-pages";
import { useAfterPageData } from "./useAfterPageData";
import { useContent } from "./useContent";

export function useDraftCount(organization: OrganizationDto): number {
  const isAfterPageData = useAfterPageData();
  const { data: content } = useContent(organization.id, {
    enabled: isAfterPageData && hasFullAccess(organization),
  });

  return content?.status === "on" ? content.draftCount : 0;
}
