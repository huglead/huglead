"use client";

import type { CampaignDto } from "@huglead/shared/dtos";
import type { UpdateCampaignBody } from "@huglead/shared/validators";
import type { Autosave } from "./useAutosave";
import { useStoredField, type StoredFieldOptions } from "./useStoredField";
import { useUpdateCampaign } from "./useUpdateCampaign";

interface CampaignFieldOptions<T> extends StoredFieldOptions<T, CampaignDto, UpdateCampaignBody> {
  campaign: CampaignDto;
  organizationId: string;
}

export function useCampaignField<T>({
  campaign,
  organizationId,
  ...field
}: Readonly<CampaignFieldOptions<T>>): Autosave<T> {
  const { mutateAsync: updateCampaign } = useUpdateCampaign({
    campaignId: campaign.id,
    organizationId,
  });

  return useStoredField({
    ...field,
    scope: `campaign:${campaign.id}`,
    stored: campaign,
    update: updateCampaign,
  });
}
