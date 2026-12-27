import { LeadMessages } from "@web/components/leads/LeadMessages";
import { LeadWhy } from "@web/components/leads/LeadWhy";
import { useChangeLead } from "@web/hooks/useChangeLead";
import type { OpenLead } from "@web/hooks/useOpenLead";
import { useLayoutEffect, useRef, useState } from "react";
import { organization } from "../../fixtures";
import { ease, lerp, progress } from "../../kit/math/motion";
import { useSeconds } from "../../kit/useSeconds";
import { CopyButton } from "../../product/MessageCard";
import { ProductStage } from "../../product/ProductStage";
import { refuseInteraction } from "../../product/refuse-interaction";
import { draft } from "./cast";
import { glide } from "./path";
import { Sheet, type SheetLight } from "./Sheet";
import { at, carryAt, clicked, PANEL, riseAt, TAKE } from "./timeline";

const TRUCKED = 705;
const ENTRY = 420;
/** Finds the button both as "Copy" and as "Copied", so it always comes back from its press. */
const COPY = "Cop";
/** In the app, the panel's header leaves this space above the card. */
const WHY_SPACE = "pt-5.25";
/** The app writes the message when a lead is opened. Here it is already written. */
const opened: OpenLead = {
  request: { isRetry: false, status: "success" },
  retry: refuseInteraction,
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
      <div className="relative">
        <LeadMessages changeLead={changeLead} lead={lead} openLead={opened} />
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

  if (seconds < at.panel || seconds > at.home + TAKE.home) {
    return null;
  }

  const enter = progress(seconds, { at: at.panel, duration: 1.5, easing: glide });
  const cut = PANEL.why * progress(seconds, { at: at.push + 0.04, duration: 0.7, easing: glide });

  return (
    <Sheet
      height={PANEL.why + PANEL.message - cut}
      light={lightAt(seconds)}
      radius={PANEL.radius}
      width={PANEL.width}
      x={PANEL.x - TRUCKED + carryAt(seconds) + (1 - enter) * ENTRY}
      y={PANEL.y - PANEL.why + cut + riseAt(seconds)}
    >
      <div style={{ transform: `translateY(${-cut - cut / PANEL.why}px)` }}>
        <ProductStage
          presses={[
            { at: clicked.copy, label: COPY },
            { at: clicked.sent, label: "Mark as sent" },
          ]}
          width={PANEL.width}
        >
          <LeadSections why={1 - progress(seconds, { at: at.push - 0.06, duration: 0.24 })} />
        </ProductStage>
      </div>
    </Sheet>
  );
}
