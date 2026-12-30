"use client";

import type { OrganizationDto } from "@huglead/shared/dtos";
import { offersContent } from "../lib/organization-pages";
import { useAfterPageData } from "./useAfterPageData";
import { useContent } from "./useContent";

export function useIsContentOffered(organization: OrganizationDto): boolean {
  const isAfterPageData = useAfterPageData();
  const { data: content } = useContent(organization.id, { enabled: isAfterPageData });

  return offersContent(organization, content);
}
