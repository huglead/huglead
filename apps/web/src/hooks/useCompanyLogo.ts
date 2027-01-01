"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { CompanyLogoAnswerDto } from "@huglead/shared/dtos";
import { unwrapJson } from "../lib/api-response";
import type { Competitor } from "../lib/competitors";
import { useApiClient } from "../providers/ApiClientProvider";
import { useLookupOnce } from "./useLookupOnce";

interface UseCompanyLogoOptions {
  company: Competitor;
  enabled: boolean;
  organizationId: string;
}

export function useCompanyLogo({
  company: { domain, linkedinUrl, name, xHandle },
  enabled,
  organizationId,
}: UseCompanyLogoOptions): string | null {
  const apiClient = useApiClient();
  const hasSource = domain !== null || linkedinUrl !== null || xHandle !== null;
  const query = {
    name,
    ...(domain !== null && { domain }),
    ...(linkedinUrl !== null && { linkedinUrl }),
    ...(xHandle !== null && { xHandle }),
  };
  const search = useLookupOnce<Extract<CompanyLogoAnswerDto, { status: "found" }>>({
    lookUp:
      enabled && hasSource
        ? async () => {
            const body = await unwrapJson(
              () =>
                apiClient.api.organizations[":organizationId"].companies.logo.$get({
                  param: { organizationId },
                  query,
                }),
              "Failed to look the logo up",
            );

            return body.data;
          }
        : null,
    queryKey: queryKeys.companyLogo(organizationId, query),
  });

  return search.status === "found" ? search.logoUrl : null;
}
