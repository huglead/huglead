"use client";

import { ChevronLeftIcon } from "@heroicons/react/24/outline";
import { Button, cn, Heading, Text } from "@huglead/ui";
import type { ReactNode } from "react";
import { useSceneStep } from "../../hooks/useSceneStep";
import type { OnboardingProgressState } from "../../lib/onboarding-progress";
import type { SceneStep } from "../living-range/steps";
import { Note } from "../Note";
import {
  stepCardClassName,
  stepColumnClassName,
  stepHeadingId,
  stepPageClassName,
  stepProgressClassName,
} from "./onboarding-step.constant";
import { OnboardingProgress } from "./OnboardingProgress";

export interface OnboardingStepBack {
  label: string;
  onClick: () => void;
}

interface OnboardingStepShellProps {
  aside?: ReactNode;
  back?: OnboardingStepBack;
  children: ReactNode;
  description: ReactNode;
  heading: string;
  narrow?: boolean;
  notice?: string | null;
  progress?: OnboardingProgressState | null;
  scene: SceneStep;
  wide?: boolean;
}

export function OnboardingStepShell({
  aside,
  back,
  children,
  description,
  heading,
  narrow = false,
  notice = null,
  progress = null,
  scene,
  wide = false,
}: Readonly<OnboardingStepShellProps>) {
  useSceneStep(scene);

  return (
    <div className={stepPageClassName}>
      <div
        className={cn(
          stepColumnClassName,
          wide ? "max-w-160" : null,
          aside === undefined ? null : "lg:max-w-215",
        )}
      >
        <div className={stepProgressClassName}>
          {progress === null ? null : <OnboardingProgress progress={progress} />}
        </div>

        <Heading
          className={cn(
            "text-center text-heading-28 text-balance text-scene-sky outline-none",
            "sm:text-heading-36 sm:tracking-display",
          )}
          id={stepHeadingId}
          level={2}
          tabIndex={-1}
        >
          {heading}
        </Heading>
        <Text
          className={cn(
            "scene-halo mt-2 mb-4.5 max-w-135 text-center text-prose/5.75 text-scene-sky scene-halo-sky",
            "[&_a]:text-current [&_a]:underline",
            "text-balance max-sm:px-2.5 sm:mt-2.5 sm:mb-8 sm:text-base/6 sm:tracking-snug",
            wide ? "max-w-full" : null,
          )}
        >
          {description}
        </Text>

        {notice === null ? null : (
          <Note className="mb-3.5 w-full" tone="accent">
            {notice}
          </Note>
        )}

        {aside === undefined ? (
          <div className={cn(stepCardClassName, narrow ? "max-w-115" : null)}>{children}</div>
        ) : (
          <div className="grid w-full gap-3.5 lg:grid-cols-[22.5rem_minmax(0,1fr)]">
            <div className="self-start rounded-feature bg-accent-wash p-4.5 ring ring-accent/14 sm:p-7">
              {aside}
            </div>
            <div className={cn(stepCardClassName, "flex min-w-0 flex-col justify-center")}>
              {children}
            </div>
          </div>
        )}

        {back === undefined ? null : (
          <div className="scene-halo mt-3 text-scene-ground scene-halo-ground sm:mt-4.5">
            <Button data-below-card="" onClick={back.onClick} variant="scene">
              <ChevronLeftIcon />
              {back.label}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
