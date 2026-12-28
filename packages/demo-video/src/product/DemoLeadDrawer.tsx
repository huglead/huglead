import { queryKeys } from "@huglead/shared/constants";
import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { UiScopeProvider } from "@huglead/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { LeadPanel } from "@web/components/leads/LeadPanel";
import { NO_NEIGHBOURS } from "@web/lib/lead-neighbours";
import { useLayoutEffect, useState, type CSSProperties } from "react";
import { organization, type DemoLead } from "../fixtures";
import { createDemoQueryClient } from "./demo-query-client";
import { refuseInteraction } from "./refuse-interaction";

interface SeededLeadPanelProps {
  container: HTMLElement;
  lead: LeadDetailsDto;
  scroll: number;
}

function SeededLeadPanel({ container, lead, scroll }: Readonly<SeededLeadPanelProps>) {
  const [queryClient] = useState(() => {
    const client = createDemoQueryClient();
    client.setQueryData(queryKeys.lead(organization.id, lead.id), lead);
    return client;
  });

  useLayoutEffect(() => {
    container.querySelector('[role="dialog"] > *')?.scrollTo(0, scroll);
  });

  return (
    <QueryClientProvider client={queryClient}>
      <UiScopeProvider linkPrefetch={false} portalContainer={container}>
        <LeadPanel
          leadId={lead.id}
          neighbours={NO_NEIGHBOURS}
          onChanged={refuseInteraction}
          onClose={refuseInteraction}
          onPickStatus={refuseInteraction}
          onStep={refuseInteraction}
          organizationId={organization.id}
          showsCampaign={false}
          summary={lead}
        />
      </UiScopeProvider>
    </QueryClientProvider>
  );
}

interface DrawerStyle extends CSSProperties {
  "--demo-enter": number;
}

interface DemoLeadDrawerProps {
  backdrop?: boolean;
  enter?: number;
  lead: DemoLead;
  scroll?: number;
}

export function DemoLeadDrawer({
  backdrop = true,
  enter = 1,
  lead: { details },
  scroll = 0,
}: Readonly<DemoLeadDrawerProps>) {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const style: DrawerStyle = {
    "--demo-enter": enter,
    visibility: enter > 0 ? "visible" : "hidden",
  };

  return (
    <div
      className="absolute inset-0 scale-100 overflow-clip rounded-panel"
      data-demo-drawer={backdrop ? "dimmed" : "bare"}
      ref={setContainer}
      style={style}
    >
      {container === null ? null : (
        <SeededLeadPanel
          container={container}
          key={JSON.stringify(details)}
          lead={details}
          scroll={scroll}
        />
      )}
    </div>
  );
}
