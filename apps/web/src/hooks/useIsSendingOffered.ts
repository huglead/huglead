"use client";

import type { OrganizationDto } from "@huglead/shared/dtos";
import { offersSending } from "../lib/organization-pages";
import { useAfterPageData } from "./useAfterPageData";
import { useSending } from "./useSending";

export function useIsSendingOffered(organization: OrganizationDto): boolean {
  const isAfterPageData = useAfterPageData();
  const { data: sending } = useSending(organization.id, {
    enabled: isAfterPageData,
  });

  return offersSending(organization, sending);
}
