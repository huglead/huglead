"use client";

import type { LeadDetailsDto, LeadListDto, LeadSummaryDto } from "@huglead/shared/dtos";
import { cn, Tabs, TabsList, TabsPanel, TabsTab, Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { useReachedLeadLimit } from "../../hooks/useLeadUsage";
import { leadStatusLabels } from "../../lib/lead-labels";
import {
  countFoundLeads,
  leadsHref,
  leadStatusTabs,
  matchingStatusCount,
  shownLeadStatus,
  shownLeadStatuses,
  showsSeveralCampaigns,
  type LeadsView,
} from "../../lib/leads-view";
import { SetupDelayed } from "../organizations/product/SetupDelayed";
import {
  LEAD_PANEL_CLASS,
  LEAD_SORT_CLASS,
  LEAD_TAB_CLASS,
  LEAD_TABS_CLASS,
} from "./lead-list-styles";
import { LeadListPager } from "./LeadListPager";
import { LeadListPanel } from "./LeadListPanel";
import { LeadRow } from "./LeadRow";
import { LeadsEmptyState } from "./LeadsEmptyState";
import { LeadSort } from "./LeadSort";
import { XAccountNotes } from "./XAccountNotes";

interface LeadListProps {
  answeredView: LeadsView;
  leads: readonly LeadSummaryDto[];
  list: LeadListDto;
  onChanged: (lead: LeadDetailsDto) => void;
  onOpenLead: (leadId: string) => void;
  onPickStatus: (leadId: string) => void;
  onShow: (change: Partial<Omit<LeadsView, "leadId" | "page">>) => void;
  onShowAll: () => void;
  organizationId: string;
  organizationSlug: string;
  updating: boolean;
  view: LeadsView;
}

interface LeadStatusTabProps {
  active: boolean;
  children: ReactNode;
  count: number;
  value: string;
}

const ALL = "all";
const SEVERAL = "several";

function statusesOfTab(value: string): LeadsView["statuses"] {
  return shownLeadStatuses.filter((status) => status === value);
}

function revealTab(tab: HTMLElement | null): void {
  tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function LeadStatusTab({ active, children, count, value }: Readonly<LeadStatusTabProps>) {
  return (
    <TabsTab
      className={LEAD_TAB_CLASS}
      onFocus={({ currentTarget, relatedTarget }) => {
        if (relatedTarget !== null && currentTarget.matches(":focus-visible")) {
          revealTab(currentTarget);
        }
      }}
      ref={active ? revealTab : undefined}
      value={value}
    >
      {children} <span className="font-normal text-fg-muted tabular-nums">{count}</span>
    </TabsTab>
  );
}

export function LeadList({
  answeredView,
  leads,
  list,
  onChanged,
  onOpenLead,
  onPickStatus,
  onShow,
  onShowAll,
  organizationId,
  organizationSlug,
  updating,
  view,
}: Readonly<LeadListProps>) {
  const { activity, setupIssue } = list;
  const matching = matchingStatusCount(list);
  const leadLimit = useReachedLeadLimit(organizationId);
  const isSetupDelayed = leadLimit === null && setupIssue === "delayed";
  const status = shownLeadStatus(view);
  const shownTab = status ?? (view.statuses.length === 0 ? ALL : SEVERAL);
  const tabs = leadStatusTabs(list, view);
  const hasTabs = tabs.length > 0;
  const emptyState = (
    <LeadsEmptyState
      activity={activity}
      framed={!hasTabs}
      leadLimit={leadLimit}
      onShowAll={onShowAll}
      organizationSlug={organizationSlug}
      setupIssue={setupIssue}
      view={answeredView}
    />
  );

  if (!hasTabs && leads.length === 0) {
    return (
      <>
        <XAccountNotes />
        {isSetupDelayed ? <SetupDelayed as="page" /> : emptyState}
      </>
    );
  }

  return (
    <>
      {isSetupDelayed ? <SetupDelayed as="note" /> : null}
      <XAccountNotes />
      <Tabs
        className={LEAD_PANEL_CLASS}
        onValueChange={(value: string) => onShow({ statuses: statusesOfTab(value) })}
        value={shownTab}
      >
        <div className="flex">
          <div className="min-w-0 flex-1">
            <TabsList aria-label="Status" className={LEAD_TABS_CLASS}>
              <LeadStatusTab
                active={shownTab === ALL}
                count={countFoundLeads(matching)}
                value={ALL}
              >
                All
              </LeadStatusTab>
              {tabs.map((tab) => (
                <LeadStatusTab
                  active={tab === shownTab}
                  count={matching[tab]}
                  key={tab}
                  value={tab}
                >
                  {leadStatusLabels[tab]}
                </LeadStatusTab>
              ))}
            </TabsList>
          </div>
          <div className={LEAD_SORT_CLASS}>
            <LeadSort onSort={onShow} order={view} />
          </div>
        </div>
        <TabsPanel value={shownTab}>
          {leads.length === 0 ? (
            <div className={cn("transition-opacity duration-150", updating ? "opacity-60" : "")}>
              {emptyState}
            </div>
          ) : (
            <>
              {status === "hidden" ? (
                <Text className="px-4 py-3 text-fg-soft md:px-5">
                  These leads work at your company or a competitor, don&apos;t match your targeting,
                  or have a throwaway or suspended Reddit account.
                </Text>
              ) : null}
              <LeadListPanel dimmed={updating} sorting={{ onSort: onShow, order: view }}>
                {leads.map((lead) => (
                  <LeadRow
                    hasSequences={list.inSequence !== undefined}
                    href={leadsHref(organizationSlug, { ...view, leadId: lead.id })}
                    key={lead.id}
                    lead={lead}
                    onChanged={onChanged}
                    onOpen={onOpenLead}
                    onPickStatus={onPickStatus}
                    organizationId={organizationId}
                    showsCampaign={showsSeveralCampaigns(list, answeredView)}
                  />
                ))}
              </LeadListPanel>
              <LeadListPager list={list} organizationSlug={organizationSlug} view={view} />
            </>
          )}
        </TabsPanel>
      </Tabs>
    </>
  );
}
