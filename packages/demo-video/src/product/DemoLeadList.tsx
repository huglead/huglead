import { LeadList } from "@web/components/leads/LeadList";
import { defaultLeadsView, type LeadsView } from "@web/lib/leads-view";
import { useLayoutEffect, useRef } from "react";
import { listOf, organization, type DemoLead } from "../fixtures";
import { revealStyle } from "../kit/math/motion";
import { refuseInteraction } from "./refuse-interaction";

const VIEW: LeadsView = { ...defaultLeadsView, direction: "desc", sort: "found" };
const ROWS = '[role="rowgroup"] > [role="row"]';

interface DemoLeadListProps {
  leads: readonly DemoLead[];
  reveal?: (index: number) => number;
}

export function DemoLeadList({ leads, reveal }: Readonly<DemoLeadListProps>) {
  const ref = useRef<HTMLDivElement>(null);
  const list = listOf(leads);

  useLayoutEffect(() => {
    if (reveal === undefined) {
      return;
    }

    ref.current?.querySelectorAll<HTMLElement>(ROWS).forEach((row, index) => {
      const { filter = "", opacity, transform } = revealStyle(reveal(index));
      Object.assign(row.style, { filter, opacity, transform });
    });
  });

  return (
    <div ref={ref}>
      <LeadList
        answeredView={VIEW}
        leads={list.leads}
        list={list}
        onChanged={refuseInteraction}
        onOpenLead={refuseInteraction}
        onPickStatus={refuseInteraction}
        onShow={refuseInteraction}
        onShowAll={refuseInteraction}
        organizationId={organization.id}
        organizationSlug={organization.slug}
        updating={false}
        view={VIEW}
      />
    </div>
  );
}
