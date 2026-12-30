"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { ContentNetwork } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { unwrapJson } from "../lib/api-response";
import { contentStartProblem } from "../lib/content-accounts";
import { useApiClient } from "../providers/ApiClientProvider";
import { useAfterPageRestore } from "./useAfterPageRestore";

interface UseConnectContentAccountResult {
  connect: (network: ContentNetwork) => void;
  leavingFor: ContentNetwork | null;
}

export function useConnectContentAccount(
  organizationId: string,
  storyId?: string,
): UseConnectContentAccountResult {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [leavingFor, setLeavingFor] = useState<ContentNetwork | null>(null);

  useAfterPageRestore(useCallback(() => setLeavingFor(null), []));

  const { mutate: connect } = useMutation({
    mutationFn: async (network: ContentNetwork) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].content.accounts.$post({
            param: { organizationId },
            json: { network, storyId },
          }),
        "Failed to start connecting",
      );

      return body.data.link;
    },
    onMutate: setLeavingFor,
    onSuccess: (link) => window.location.assign(link),
    onError: async (err, network) => {
      setLeavingFor(null);
      toast.error(contentStartProblem(err, network));
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organizationContent(organizationId),
      });
    },
  });

  return { connect, leavingFor };
}
