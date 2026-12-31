import type { LeadDetailsDto } from "@huglead/shared/dtos";
import { LeadMessages } from "@web/components/leads/LeadMessages";
import { LeadPanelHeader } from "@web/components/leads/LeadPanelHeader";
import { LeadSignals } from "@web/components/leads/LeadSignals";
import { LeadWhy } from "@web/components/leads/LeadWhy";
import type { AnswerLead } from "@web/hooks/useAnswerLead";
import { useChangeLead } from "@web/hooks/useChangeLead";
import type { LeadSender } from "@web/hooks/useLeadSender";
import type { OpenLead } from "@web/hooks/useOpenLead";
import type { PressFacts } from "@web/lib/lead-sending";
import { useLayoutEffect, useRef, useState } from "react";
import { organization } from "../../fixtures";
import { ease, lerp, progress } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import { CopyButton } from "../../product/MessageCard";
import { ProductStage } from "../../product/ProductStage";
import { refuseInteraction } from "../../product/refuse-interaction";
import { draft, RACHEL } from "./cast";
import { carryAt, riseAt, useFormat } from "./format";
import { glide } from "./path";
import { PhotosInFrame, useFound } from "./Photos";
import { Sheet, type SheetLight } from "./Sheet";
import { at, clicked, part, TAKE } from "./timeline";
import { useSettled } from "./useSettled";

const COPY = "Cop";
/** Once sent, the app offers to undo it. The sheet ends above that row. */
const UNDO_GAP = 8;
const opened: OpenLead = {
  request: { isRetry: false, status: "success" },
  retry: refuseInteraction,
};

const idle: PressFacts = { isSending: false, notice: null };

const byHand: LeadSender = {
  act: refuseInteraction,
  facts: {
    conversation: undefined,
    isUnreadable: false,
    presses: { direct: idle, email: idle, reply: idle, request: idle },
    sending: undefined,
  },
  lead: { leadId: draft.ready.id, organizationId: organization.id },
  statusOf: () => "idle",
};

const noAnswer: AnswerLead = {
  draft: null,
  isSending: false,
  markSent: refuseInteraction,
  markSentStatus: "idle",
  notice: null,
  send: refuseInteraction,
  write: refuseInteraction,
};

interface Spot {
  left: number;
  top: number;
}

function CopiedFace() {
  const ref = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);

  useLayoutEffect(() => {
    const button = [...(ref.current?.parentElement?.querySelectorAll("button") ?? [])].find(
      ({ textContent }) => textContent.trim().startsWith(COPY),
    );

    if (!button) {
      return;
    }

    setSpot({ left: button.offsetLeft, top: button.offsetTop });
    button.style.visibility = "hidden";

    return () => {
      button.style.visibility = "";
    };
  }, []);

  return (
    <div className="absolute z-10" ref={ref} style={spot ?? { visibility: "hidden" }}>
      <CopyButton copied />
    </div>
  );
}

interface LeadSectionsProps {
  lead: LeadDetailsDto;
  /** How far the panel is cut down to its message, from 0 to 1. */
  trimmed: number;
}

function LeadSections({ lead, trimmed }: Readonly<LeadSectionsProps>) {
  const { panel } = useFormat();
  const seconds = useSeconds();
  const spare = lead.status === draft.sent.status ? panel.spare : 0;
  const changeLead = useChangeLead({
    leadId: lead.id,
    onChanged: refuseInteraction,
    organizationId: organization.id,
  });
  useSettled();

  return (
    <>
      <div style={{ opacity: 1 - part(trimmed, 0.3, 0.9) }}>
        <LeadPanelHeader
          changeLead={changeLead}
          details={lead}
          editRef={null}
          isLoading={false}
          lead={lead}
          onClose={refuseInteraction}
          onEdit={refuseInteraction}
          onPickStatus={refuseInteraction}
          organizationId={organization.id}
          titleId="lead-name"
        />
        <LeadWhy lead={lead} />
      </div>
      <div
        className="relative overflow-clip"
        style={{ height: panel.message + (trimmed < 1 ? panel.signals : -UNDO_GAP - spare) }}
      >
        <LeadMessages
          answers={{ direct: noAnswer, email: noAnswer }}
          changeLead={changeLead}
          lead={lead}
          openLead={opened}
          sender={byHand}
        />
        <LeadSignals lead={lead} />
        {seconds > clicked.copy ? <CopiedFace /> : null}
      </div>
    </>
  );
}

function lightAt(seconds: number): SheetLight {
  if (seconds < clicked.sent) {
    return {
      angle: 170,
      reach: lerp(0.52, 1, progress(seconds, { at: at.light, duration: 1.3, easing: ease.travel })),
      shade: 0.9,
    };
  }

  return {
    angle: 280,
    reach:
      1 - 0.7 * progress(seconds, { at: clicked.sent + 0.35, duration: 2, easing: ease.travel }),
    shade: 0.8,
  };
}

export function Lead() {
  const seconds = useSeconds();
  const format = useFormat();
  const photoUrl = useFound()[RACHEL]?.photoUrl ?? null;
  const { isPhone, panel } = format;

  if (seconds < at.panel || seconds > at.home + TAKE.home) {
    return null;
  }

  const enter = progress(seconds, { at: at.panel, duration: 1.5, easing: glide });
  const trimmed = progress(seconds, { at: at.push, duration: 0.75, easing: glide });
  const cut = panel.top * trimmed;
  const spare = panel.spare * progress(seconds, { at: clicked.sent, duration: 0.45 });

  return (
    <Sheet
      height={panel.top - cut + panel.message - spare + panel.signals * (1 - trimmed)}
      light={lightAt(seconds)}
      radius={panel.radius}
      width={panel.width}
      x={panel.x + carryAt(format, seconds) + (1 - enter) * panel.entry}
      y={panel.y - panel.top + cut + riseAt(format, seconds)}
    >
      <div style={{ transform: `translateY(${-cut}px)` }}>
        <ProductStage
          phone={isPhone}
          presses={[
            { at: clicked.copy, label: COPY },
            { at: clicked.sent, label: "Mark as sent" },
          ]}
          showScore
          width={panel.width}
        >
          <PhotosInFrame>
            <LeadSections
              lead={{ ...(seconds > clicked.sent ? draft.sent : draft.ready), photoUrl }}
              trimmed={trimmed}
            />
          </PhotosInFrame>
        </ProductStage>
      </div>
    </Sheet>
  );
}
