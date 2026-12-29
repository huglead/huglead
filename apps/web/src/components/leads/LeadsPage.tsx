"use client";

import { Presence } from "@huglead/ui";
import { useKeepFocus } from "../../hooks/useKeepFocus";
import { useLeadNeighbours } from "../../hooks/useLeadNeighbours";
import { useLeads } from "../../hooks/useLeads";
import { useLeadsView } from "../../hooks/useLeadsView";
import { useReturnFocus } from "../../hooks/useReturnFocus";
import { useShownLeads } from "../../hooks/useShownLeads";
import {
  clearedLeadFilters,
  countLeadFilters,
  hasLeads,
  hasSeveralCampaigns,
} from "../../lib/leads-view";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { LoadErrorRetry } from "../LoadErrorRetry";
import { AppPage } from "../shell/AppPage";
import { AcceptedLeads } from "./AcceptedLeads";
import { LeadList } from "./LeadList";
import { LeadPanel } from "./LeadPanel";
import { LeadsSkeleton } from "./LeadsSkeleton";
import { LeadToolbar } from "./LeadToolbar";
import { LockedLeads } from "./LockedLeads";

function OpenLeads() {
  const { id, slug } = useActiveOrganization();
  const { closeLead, openLead, search, show, stepLead, view } = useLeadsView(slug);
  const query = useLeads(id, view);
  const { data: list, isError, isPlaceholderData, refetch } = query;
  const { answeredView, onChanged, onPickStatus, shown } = useShownLeads(query, view);
  const neighbours = useLeadNeighbours(id, view, { isPlaceholderData, list, shown });
  const { keepFocus, ref } = useKeepFocus<HTMLElement>();
  useReturnFocus(ref, view.leadId !== null);
  const hasToolbar =
    list === undefined || hasLeads(list) || view.search !== "" || countLeadFilters(view) > 0;

  return (
    <AppPage
      title="Leads"
      toolbar={
        hasToolbar ? (
          <LeadToolbar
            campaigns={list?.campaigns ?? []}
            onFilter={show}
            onSearch={search}
            view={view}
          />
        ) : null
      }
    >
      {list === undefined ? (
        isError ? (
          <LoadErrorRetry message="We couldn't load your leads." onRetry={() => void refetch()} />
        ) : (
          <LeadsSkeleton />
        )
      ) : (
        <section
          aria-label="Lead list"
          className="flex flex-col outline-none"
          ref={ref}
          tabIndex={-1}
        >
          <AcceptedLeads onOpenLead={openLead} />
          <LeadList
            answeredView={answeredView}
            leads={shown}
            list={list}
            onChanged={onChanged}
            onOpenLead={openLead}
            onPickStatus={onPickStatus}
            onShow={show}
            onShowAll={() => {
              show({ ...clearedLeadFilters, search: "" });
              keepFocus();
            }}
            organizationId={id}
            organizationSlug={slug}
            updating={isPlaceholderData}
            view={view}
          />
        </section>
      )}
      <Presence>
        {view.leadId === null ? null : (
          <LeadPanel
            leadId={view.leadId}
            neighbours={neighbours}
            onChanged={onChanged}
            onClose={closeLead}
            onPickStatus={onPickStatus}
            onStep={stepLead}
            organizationId={id}
            showsCampaign={list !== undefined && hasSeveralCampaigns(list)}
            summary={shown.find((lead) => lead.id === view.leadId)}
          />
        )}
      </Presence>
    </AppPage>
  );
}

export function LeadsPage() {
  const organization = useActiveOrganization();

  return organization.accessState === "normal" ? (
    <OpenLeads key={organization.id} />
  ) : (
    <AppPage title="Leads">
      <LockedLeads organization={organization} />
    </AppPage>
  );
}
