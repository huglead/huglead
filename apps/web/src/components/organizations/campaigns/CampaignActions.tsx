"use client";

import type { CampaignListDto } from "@huglead/shared/dtos";
import { Presence } from "@huglead/ui";
import { useState, type ReactNode } from "react";
import { ListHint, useListHint } from "../../ListHint";
import type { CampaignMenuProps } from "./CampaignMenu";
import { RenameCampaignDialog } from "./RenameCampaignDialog";

type RowActions = Pick<CampaignMenuProps, "actionHint" | "onRename">;

interface CampaignActionsProps {
  children: (actions: RowActions) => ReactNode;
  list: CampaignListDto;
  organizationId: string;
}

export function CampaignActions({
  children,
  list,
  organizationId,
}: Readonly<CampaignActionsProps>) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const actionHint = useListHint();
  const renaming = list.campaigns.find(({ id }) => id === renamingId);

  return (
    <>
      {children({ actionHint, onRename: ({ id }) => setRenamingId(id) })}
      <ListHint handle={actionHint} />

      <Presence>
        {renaming === undefined ? null : (
          <RenameCampaignDialog
            campaign={renaming}
            onClose={() => setRenamingId(null)}
            organizationId={organizationId}
          />
        )}
      </Presence>
    </>
  );
}
