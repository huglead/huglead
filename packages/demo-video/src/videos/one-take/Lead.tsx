import { LeadMessages } from "@web/components/leads/LeadMessages";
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
import { draft } from "./cast";
import { carryAt, riseAt, useFormat } from "./format";
import { glide } from "./path";
import { Sheet, type SheetLight } from "./Sheet";
import { at, clicked, part, TAKE } from "./timeline";

/** Finds the button both as "Copy" and as "Copied", so it always comes back from its press. */
const COPY = "Cop";
/** As much room above the blue card as beside it. */
const WHY_SPACE = "pt-5";
/** The app offers "Undo" in small print below a sent message. The panel ends before that line. */
const UNDO_GAP = 8;
/** The app writes the message when a lead is opened. Here it is already written. */
const opened: OpenLead = {
  request: { isRetry: false, status: "success" },
  retry: refuseInteraction,
};

const idle: PressFacts = { isSending: false, notice: null };

/** Sending with Huglead is behind a flag, so the video shows the panel without it. */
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

/** The app keeps "Copied" inside a click handler, so the kit's copy of that button lies on top. */
function CopiedFace() {
  const ref = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<Spot | null>(null);

  useLayoutEffect(() => {
    const button = ref.current?.parentElement?.querySelector("button");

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

function LeadSections({ why }: Readonly<{ why: number }>) {
  const { panel } = useFormat();
  const seconds = useSeconds();
  const lead = seconds > clicked.sent ? draft.sent : draft.ready;
  const changeLead = useChangeLead({
    leadId: lead.id,
    onChanged: refuseInteraction,
    organizationId: organization.id,
  });

  return (
    <>
      <div className={WHY_SPACE} style={{ opacity: why }}>
        <LeadWhy lead={lead} />
      </div>
      <div
        className="relative overflow-hidden"
        style={{ height: panel.message - (lead === draft.sent ? panel.spare : 0) - UNDO_GAP }}
      >
        <LeadMessages
          answers={{ direct: noAnswer, email: noAnswer }}
          changeLead={changeLead}
          lead={lead}
          openLead={opened}
          sender={byHand}
        />
        {seconds > clicked.copy ? <CopiedFace /> : null}
      </div>
    </>
  );
}

/** The light finds the reason first, then comes down to the message. At dusk it stays on "Sent". */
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
  const { panel } = format;

  if (seconds < at.panel || seconds > at.home + TAKE.home) {
    return null;
  }

  const enter = progress(seconds, { at: at.panel, duration: 1.5, easing: glide });
  const trimmed = progress(seconds, { at: at.push, duration: 0.75, easing: glide });
  const cut = panel.why * trimmed;
  // In step with the camera, so the panel's lower edge only ever rises.
  const pushed = progress(seconds, { at: at.push, duration: TAKE.push, easing: glide });
  const spare =
    panel.spare * (1 - pushed + progress(seconds, { at: clicked.sent, duration: 0.45 }));

  return (
    <Sheet
      height={panel.why + panel.message - cut - spare}
      light={lightAt(seconds)}
      radius={panel.radius}
      width={panel.width}
      x={panel.x + carryAt(format, seconds) + (1 - enter) * panel.entry}
      y={panel.y - panel.why + cut + riseAt(format, seconds)}
    >
      <div style={{ transform: `translateY(${-cut}px)` }}>
        <ProductStage
          presses={[
            { at: clicked.copy, label: COPY },
            { at: clicked.sent, label: "Mark as sent" },
          ]}
          width={panel.width}
        >
          <LeadSections why={1 - part(trimmed, 0, 0.45)} />
        </ProductStage>
      </div>
    </Sheet>
  );
}
