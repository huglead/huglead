import { cn, UiScopeProvider } from "@huglead/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { SessionViewerContext, type SessionViewer } from "@web/hooks/useSessionUser";
import { ActiveOrganizationProvider } from "@web/providers/ActiveOrganizationProvider";
import { ApiClientProvider } from "@web/providers/ApiClientProvider";
import { useEffectEvent, useLayoutEffect, useState, type ReactNode } from "react";
import { cancelRender } from "remotion";
import { organization } from "../fixtures";
import { pressAt, pressStyle } from "../kit/math/motion";
import { useSeconds } from "../kit/useSeconds";
import { createDemoQueryClient } from "./demo-query-client";
import { refuseInteraction } from "./refuse-interaction";

const SCORE_NAME = /^AI score(?: \d of 3, .+)?$/u;
const OPENED_LEAD = /\/leads\/[^/]+\/opened$/u;

const visitor: SessionViewer = { signOut: refuseInteraction, user: null };

async function answerRequest(input: RequestInfo | URL): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);

  if (OPENED_LEAD.test(url)) {
    return Promise.withResolvers<Response>().promise;
  }

  return cancelRender(
    new Error(`A product component asked the api for ${url}. Seed that query from the fixtures.`),
  );
}

export interface ButtonPress {
  at: number;
  label: string;
}

function hideScores(stage: HTMLElement): void {
  for (const element of stage.querySelectorAll("div, span")) {
    const name = element.getAttribute("aria-label") ?? element.textContent.trim();
    element.toggleAttribute("data-demo-score", SCORE_NAME.test(name));
  }
}

function showPresses(stage: HTMLElement, presses: readonly ButtonPress[], seconds: number): void {
  for (const button of stage.querySelectorAll<HTMLElement>("button, a")) {
    const own = presses.filter(({ label }) => button.textContent.trim().startsWith(label));

    if (own.length > 0) {
      const amount = Math.max(...own.map(({ at }) => pressAt(seconds, at)));
      Object.assign(button.style, pressStyle(amount));
    }
  }
}

interface ProductStageProps {
  children: ReactNode;
  className?: string;
  height?: number;
  phone?: boolean;
  presses?: readonly ButtonPress[];
  scale?: number;
  showScore?: boolean;
  width: number;
}

export function ProductStage({
  children,
  className,
  height,
  phone = false,
  presses = [],
  scale = 1,
  showScore = false,
  width,
}: Readonly<ProductStageProps>) {
  const seconds = useSeconds();
  const [queryClient] = useState(createDemoQueryClient);
  const [stage, setStage] = useState<HTMLElement | null>(null);

  const dress = useEffectEvent((target: HTMLElement) => {
    showPresses(target, presses, seconds);

    if (!showScore) {
      hideScores(target);
    }
  });

  useLayoutEffect(() => {
    if (stage !== null) {
      dress(stage);
    }
  });

  useLayoutEffect(() => {
    if (stage === null) {
      return;
    }

    const observer = new MutationObserver(() => dress(stage));
    observer.observe(stage, { characterData: true, childList: true, subtree: true });
    return () => observer.disconnect();
  }, [stage]);

  return (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider fetch={answerRequest}>
        <ActiveOrganizationProvider organization={organization}>
          <SessionViewerContext value={visitor}>
            <UiScopeProvider linkPrefetch={false} portalContainer={stage}>
              <div
                className={cn("relative origin-top-left font-sans text-fg", className)}
                data-demo-phone={phone ? "" : undefined}
                ref={setStage}
                style={{ height, transform: `scale(${scale})`, width }}
              >
                {stage === null ? null : children}
              </div>
            </UiScopeProvider>
          </SessionViewerContext>
        </ActiveOrganizationProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  );
}
