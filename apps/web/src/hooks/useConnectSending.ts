"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { SendingAccountKind } from "@huglead/shared/dtos";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { getErrorMessage, unwrapJson } from "../lib/api-response";
import { SENDING_ERROR_MESSAGES, SENDING_FAILED } from "../lib/sending";
import { useApiClient } from "../providers/ApiClientProvider";
import { useAfterPageRestore } from "./useAfterPageRestore";

interface UseConnectSendingResult {
  connect: (kind: SendingAccountKind) => void;
  leavingFor: SendingAccountKind | null;
}

export function useConnectSending(
  organizationId: string,
  campaignId?: string,
): UseConnectSendingResult {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [leavingFor, setLeavingFor] = useState<SendingAccountKind | null>(null);

  useAfterPageRestore(useCallback(() => setLeavingFor(null), []));

  const { mutate: connect } = useMutation({
    mutationFn: async (kind: SendingAccountKind) => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].sending.connections.$post({
            param: { organizationId },
            json: { campaignId, kind },
          }),
        SENDING_FAILED,
      );

      return body.data.link;
    },
    onMutate: setLeavingFor,
    onSuccess: (link) => window.location.assign(link),
    onError: async (err) => {
      setLeavingFor(null);
      toast.error(getErrorMessage(err, SENDING_FAILED, SENDING_ERROR_MESSAGES));
      await queryClient.invalidateQueries({
        queryKey: queryKeys.organizationSending(organizationId),
      });
    },
  });

  return { connect, leavingFor };
}
