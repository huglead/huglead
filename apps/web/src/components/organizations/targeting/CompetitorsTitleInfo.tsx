"use client";

import { productLimits } from "@huglead/shared/constants";
import { InfoHint } from "@huglead/ui";
import { useOrganizationProduct } from "../../../hooks/useOrganizationProduct";
import { isUnwatched } from "../../../lib/competitors";
import { canManageOrganization } from "../../../lib/organization-permissions";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";

export function CompetitorsTitleInfo() {
  const { id, viewerRole } = useActiveOrganization();
  const { data: product = null } = useOrganizationProduct(id);
  const canFix = canManageOrganization(viewerRole);
  const stored = canFix ? (product?.competitors ?? []) : [];
  const unwatched = stored.filter((competitor) => isUnwatched(competitor, product));
  const names = unwatched.map(({ name }) => name).join(", ");

  return (
    <InfoHint about="Competitors" tone={unwatched.length === 0 ? "default" : "attention"}>
      {unwatched.length === 0 ? null : (
        <p>
          <strong>
            Without a LinkedIn page or an X account, Huglead can&apos;t watch: {names}. Add one in
            the list.
          </strong>
        </p>
      )}
      <p>
        Huglead watches a competitor through its LinkedIn page or X account, starting a few minutes
        after you add it. On LinkedIn, it also reads posts by up to{" "}
        {productLimits.competitors.MAX_EMPLOYEES} people who work there.
      </p>
      <p>
        People who work for a competitor don&apos;t become leads. The ones already in your list move
        to your hidden leads, unless you contacted them.
      </p>
    </InfoHint>
  );
}
