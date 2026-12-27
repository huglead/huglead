"use client";

import { InfoHint } from "@huglead/ui";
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
  const { data: style } = useMessageStyle(id, { enabled: canChange });

  return canChange && style !== undefined ? (
    <InfoHint about="Messages">{styleInfo(style)}</InfoHint>
  ) : null;
}
