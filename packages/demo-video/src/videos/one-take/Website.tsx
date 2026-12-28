import { cn, Heading, Text } from "@huglead/ui";
import { LogoLockup } from "@web/components/LogoLockup";
import { stepProgressClassName } from "@web/components/organizations/onboarding-step.constant";
import { OnboardingProgress } from "@web/components/organizations/OnboardingProgress";
import { OnboardingWebsiteForm } from "@web/components/organizations/OnboardingWebsiteForm";
import type { OnboardingStart } from "@web/hooks/useOnboardingStart";
import { SessionViewerContext, type SessionViewer } from "@web/hooks/useSessionUser";
import { useLayoutEffect } from "react";
import { useDelayRender } from "remotion";
import { useSeconds } from "../../kit/useSeconds";
import { ProductStage } from "../../product/ProductStage";
import { refuseInteraction } from "../../product/refuse-interaction";
import { WEBSITE } from "./cast";
import { useFormat } from "./format";
import { TILT } from "./Sheet";
import { at, clicked } from "./timeline";

const STEP = { count: 13, position: 1 } as const;

const start: OnboardingStart = {
  analyze: refuseInteraction,
  analyzing: false,
  endHandOver: () => undefined,
  fillIn: refuseInteraction,
  filledInAt: null,
  handedOver: false,
  handOver: refuseInteraction,
  isAdditional: false,
  pending: false,
  refusal: null,
  setTypedWebsite: refuseInteraction,
  website: null,
};

const visitor: SessionViewer = { signOut: refuseInteraction, user: null };

/** The progress bar takes its first width one frame late, so the picture has to wait for it. */
function useSettled(): void {
  const { continueRender, delayRender } = useDelayRender();

  useLayoutEffect(() => {
    const handle = delayRender("Settling the progress bar");
    const settle = () => continueRender(handle);
    requestAnimationFrame(() => requestAnimationFrame(settle));
    return settle;
  }, [continueRender, delayRender]);
}

interface StepHeadProps {
  opacity: number;
  x: number;
  y: number;
}

export function StepHead({ opacity, x, y }: Readonly<StepHeadProps>) {
  const { card, head } = useFormat();
  useSettled();

  return (
    <div
      className="absolute top-0 left-0"
      style={{ opacity, transform: `translate(${x}px, ${y}px) ${TILT}` }}
    >
      <div
        className="absolute bottom-0 flex flex-col items-center"
        style={{ left: card.left, width: card.formWidth }}
      >
        <div className={stepProgressClassName}>
          <OnboardingProgress progress={STEP} />
        </div>
        <Heading className={cn("text-center text-balance", head.heading)} level={2}>
          Start with your website
        </Heading>
        <Text
          className={cn(
            "mt-2.5 max-w-full text-center text-base/6 tracking-snug text-balance text-fg-soft",
            head.intro,
          )}
        >
          Enter your company&apos;s website. We read it and write your company profile from it.
        </Text>
      </div>
      <div className="absolute" style={head.logo}>
        <LogoLockup />
      </div>
    </div>
  );
}

export function WebsiteForm() {
  const seconds = useSeconds();
  const { card, head } = useFormat();
  const isFocused = seconds > clicked.field && seconds < clicked.analyze;

  return (
    <ProductStage
      className={cn(head.form, isFocused ? "[&_input]:ring-2 [&_input]:ring-accent" : null)}
      presses={[{ at: clicked.analyze, label: "Analyze" }]}
      width={card.formWidth}
    >
      <SessionViewerContext value={visitor}>
        <OnboardingWebsiteForm
          onTextChange={refuseInteraction}
          organizationId={null}
          product={null}
          start={start}
          text={seconds > at.paste && seconds < at.home ? WEBSITE : ""}
        />
      </SessionViewerContext>
    </ProductStage>
  );
}
