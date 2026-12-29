import { cn, UiScopeProvider } from "@huglead/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { ActiveOrganizationProvider } from "@web/providers/ActiveOrganizationProvider";
import { ApiClientProvider } from "@web/providers/ApiClientProvider";
import { useEffectEvent, useLayoutEffect, useState, type ReactNode } from "react";
import { cancelRender } from "remotion";
import { organization } from "../fixtures";
import { pressAt, pressStyle } from "../kit/math/motion";
import { useSeconds } from "../kit/useSeconds";
import { createDemoQueryClient } from "./demo-query-client";

const SCORE_TEXT = /^AI score( \d of 3)?$/u;
/** The app reports each lead it opens. That needs no answer, because the fixtures are complete. */
const OPENED_LEAD = /\/leads\/[^/]+\/opened$/u;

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
    element.toggleAttribute("data-demo-score", SCORE_TEXT.test(element.textContent.trim()));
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
  presses?: readonly ButtonPress[];
  scale?: number;
  showScore?: boolean;
  width: number;
}

export function ProductStage({
  children,
  className,
  height,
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
          <UiScopeProvider linkPrefetch={false} portalContainer={stage}>
            <div
              className={cn("relative origin-top-left font-sans text-fg", className)}
              ref={setStage}
              style={{ height, transform: `scale(${scale})`, width }}
            >
              {stage === null ? null : children}
            </div>
          </UiScopeProvider>
        </ActiveOrganizationProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  );
}
