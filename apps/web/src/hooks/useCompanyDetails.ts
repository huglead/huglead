"use client";

import { queryKeys } from "@huglead/shared/constants";
import { unwrapJson } from "../lib/api-response";
import type { CompanyDetailsResult, CompanyDetailsState } from "../lib/company-search";
import type { CompanyPage } from "../lib/competitors";
import { useApiClient } from "../providers/ApiClientProvider";
import { useLookupOnce } from "./useLookupOnce";

interface UseCompanyDetailsOptions {
  company: CompanyPage | null;
  organizationId: string;
}

export function useCompanyDetails({
  company,
  organizationId,
}: UseCompanyDetailsOptions): CompanyDetailsState {
  const apiClient = useApiClient();
  const query = { linkedinUrl: company?.linkedinUrl ?? "", name: company?.name ?? "" };
  const search = useLookupOnce<CompanyDetailsResult>({
    lookUp:
      company === null
        ? null
        : async () => {
            const body = await unwrapJson(
              () =>
                apiClient.api.organizations[":organizationId"].companies.details.$get({
                  param: { organizationId },
                  query,
                }),
              "Failed to look the company up",
            );

            return body.data;
          },
    queryKey: queryKeys.companyDetails(organizationId, query),
  });

  return company === null ? { status: "idle" } : search;
}
