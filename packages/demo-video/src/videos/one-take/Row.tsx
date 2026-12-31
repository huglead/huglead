import type { LeadSummaryDto } from "@huglead/shared/dtos";
import { LEAD_GRID_CLASS } from "@web/components/leads/lead-list-styles";
import { LeadRow } from "@web/components/leads/LeadRow";
import { defaultLeadsView, leadsHref } from "@web/lib/leads-view";
import { organization } from "../../fixtures";
import { refuseInteraction } from "../../product/refuse-interaction";

interface RowProps {
  lead: LeadSummaryDto;
}

/** One row of the Leads page. Its columns come from the list around it, so each row brings its own. */
export function Row({ lead }: Readonly<RowProps>) {
  return (
    <div className="@container">
      <div className={LEAD_GRID_CLASS}>
        <LeadRow
          href={leadsHref(organization.slug, { ...defaultLeadsView, leadId: lead.id })}
          lead={lead}
          onChanged={refuseInteraction}
          onOpen={refuseInteraction}
          onPickStatus={refuseInteraction}
          organizationId={organization.id}
          showsCampaign={false}
        />
      </div>
    </div>
  );
}
