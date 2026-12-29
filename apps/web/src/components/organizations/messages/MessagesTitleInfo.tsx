"use client";

import { InfoHint } from "@huglead/ui";
import { useChosenCampaign } from "../../../hooks/useChosenCampaign";
import { useMessageStyle } from "../../../hooks/useMessageStyle";
import { useOrganizationProduct } from "../../../hooks/useOrganizationProduct";
import { styleInfo } from "../../../lib/message-style";
import { canManageOrganization } from "../../../lib/organization-permissions";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";

export function MessagesTitleInfo() {
  const { accessState, id, viewerRole } = useActiveOrganization();
  const { data: product } = useOrganizationProduct(id);
  const isBuilding = (product?.status ?? "building") === "building";
  const canChange = accessState === "normal" && canManageOrganization(viewerRole) && !isBuilding;
  const { campaign } = useChosenCampaign(id, { enabled: canChange });

  return canChange && campaign !== null ? (
    <MessageStyleInfo campaignId={campaign.id} organizationId={id} />
  ) : null;
}

interface MessageStyleInfoProps {
  campaignId: string;
  organizationId: string;
}

function MessageStyleInfo({ campaignId, organizationId }: Readonly<MessageStyleInfoProps>) {
  const { data: style } = useMessageStyle({ campaignId, organizationId });

  return style === undefined ? null : <InfoHint about="Messages">{styleInfo(style)}</InfoHint>;
}
