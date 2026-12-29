import { queryKeys } from "@huglead/shared/constants";
import { QueryClient } from "@tanstack/react-query";
import { leadUsage, organization, sending, xAccountsNotFound } from "../fixtures";

export function createDemoQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: Infinity,
        refetchOnMount: false,
        refetchOnReconnect: false,
        refetchOnWindowFocus: false,
        retry: false,
        staleTime: "static",
      },
    },
  });

  client.setQueryData(queryKeys.leadUsage(organization.id), leadUsage);
  client.setQueryData(queryKeys.organizationSending(organization.id), sending);
  client.setQueryData(queryKeys.xAccountsNotFound(organization.id), xAccountsNotFound);

  return client;
}
