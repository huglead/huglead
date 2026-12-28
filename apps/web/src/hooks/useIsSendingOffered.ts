"use client";

import type { OrganizationDto } from "@huglead/shared/dtos";
import { mayAskAboutSending } from "../lib/organization-pages";
import { useAfterPageData } from "./useAfterPageData";
import { useSending } from "./useSending";

export function useIsSendingOffered(organization: OrganizationDto): boolean {
  const isAfterPageData = useAfterPageData();
  const { data: sending } = useSending(organization.id, {
    enabled: isAfterPageData && mayAskAboutSending(organization),
  });

  return sending !== undefined && sending.status !== "off";
}
