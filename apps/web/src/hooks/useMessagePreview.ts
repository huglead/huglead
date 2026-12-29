"use client";

import { queryKeys } from "@huglead/shared/constants";
import type { MessagePreviewDto } from "@huglead/shared/dtos";
import { useQuery } from "@tanstack/react-query";
import { isMissing, unwrapJson } from "../lib/api-response";
import { useApiClient } from "../providers/ApiClientProvider";
import type { CampaignMessages } from "./useMessageStyle";

const MAX_RETRIES = 2;

interface MessagePreviewOptions extends CampaignMessages {
  isEnabled: boolean;
  leadId: string | null;
  subject: string | null;
  text: string;
}

export function useMessagePreview({
  campaignId,
  isEnabled,
  leadId,
  organizationId,
  subject,
  text,
}: MessagePreviewOptions) {
  const apiClient = useApiClient();

  return useQuery<MessagePreviewDto>({
    enabled: isEnabled,
    queryKey: queryKeys.messagePreview(organizationId, campaignId, subject, text, leadId),
    queryFn: async () => {
      const body = await unwrapJson(
        () =>
          apiClient.api.organizations[":organizationId"].messages.preview.$post({
            json: { leadId, subject, text },
            param: { organizationId },
            query: { campaign: campaignId },
          }),
        "Failed to load the preview",
      );

      return body.data;
    },
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === campaignId ? previous : undefined,
    retry: (failureCount, error) => !isMissing(error) && failureCount < MAX_RETRIES,
    staleTime: 0,
  });
}
