import { LeadList } from "@web/components/leads/LeadList";
import { useLayoutEffect, useRef } from "react";
import { listOf, organization, type DemoLead } from "../fixtures";
import { revealStyle } from "../kit/math/motion";
import { refuseInteraction } from "./refuse-interaction";

const VIEW = { leadId: null, page: 1, status: null };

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

    ref.current?.querySelectorAll<HTMLElement>("ul > li").forEach((row, index) => {
      const { filter = "", opacity, transform } = revealStyle(reveal(index));
      Object.assign(row.style, { filter, opacity, transform });
    });
  });

  return (
    <div ref={ref}>
      <LeadList
        leads={list.leads}
        list={list}
        onChanged={refuseInteraction}
        onOpenLead={refuseInteraction}
        onShowStatus={refuseInteraction}
        organizationId={organization.id}
        organizationSlug={organization.slug}
        updating={false}
        view={VIEW}
      />
    </div>
  );
}
