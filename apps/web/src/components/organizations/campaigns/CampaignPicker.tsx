"use client";

import type { CampaignDto } from "@huglead/shared/dtos";
import { Select } from "@huglead/ui";
import { useId } from "react";
import { campaignHref } from "../../../lib/campaigns";
import { pushHref } from "../../../lib/push-href";
import { leaveOnceSure } from "../../../lib/unsaved-changes";

interface CampaignPickerProps {
  campaigns: readonly CampaignDto[];
  chosenId: string;
  path: string;
}

export function CampaignPicker({ campaigns, chosenId, path }: Readonly<CampaignPickerProps>) {
  const id = useId();

  return (
    <div className="flex items-center gap-2.5">
      <label className="shrink-0 text-sm/5 text-fg-soft" htmlFor={id}>
        Campaign
      </label>
      <Select
        className="min-w-0 max-lg:flex-1 sm:h-9 lg:w-72"
        id={id}
        onValueChange={(picked) => leaveOnceSure(() => pushHref(campaignHref(path, picked)))}
        options={campaigns.map(({ id: value, name, state }) => ({
          badge: state === "paused" ? "Paused" : undefined,
          label: name,
          value,
        }))}
        value={chosenId}
      />
    </div>
  );
}
