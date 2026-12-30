"use client";

import type { OrganizationDto } from "@huglead/shared/dtos";
import type { ActiveContent } from "../lib/content-accounts";
import { offersContent } from "../lib/organization-pages";
import { useAfterPageData } from "./useAfterPageData";
import { useContent } from "./useContent";

export function useOfferedContent(organization: OrganizationDto): ActiveContent | null {
  const isAfterPageData = useAfterPageData();
  const { data: content } = useContent(organization.id, { enabled: isAfterPageData });

  return content?.status === "on" && offersContent(organization, content) ? content : null;
}
