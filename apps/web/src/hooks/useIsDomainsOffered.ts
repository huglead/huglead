"use client";

import type { OrganizationDto } from "@huglead/shared/dtos";
import { offersDomains } from "../lib/organization-pages";
import { useAfterPageData } from "./useAfterPageData";
import { useDomains } from "./useDomains";

export function useIsDomainsOffered(organization: OrganizationDto): boolean {
  const isAfterPageData = useAfterPageData();
  const { data: domains } = useDomains(organization.id, { enabled: isAfterPageData });

  return offersDomains(organization, domains);
}
