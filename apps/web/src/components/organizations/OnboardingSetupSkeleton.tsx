import { cn } from "@huglead/ui";
import {
  stepCardClassName,
  stepColumnClassName,
  stepPageClassName,
  stepProgressClassName,
} from "./onboarding-step.constant";

const BAR = cn("skeleton block rounded-chip");
const SCENE_BAR = cn(BAR, "text-scene-sky skeleton-on-scene");

export function OnboardingSetupSkeleton() {
  return (
    <div className={stepPageClassName}>
      <div aria-hidden="true" className={cn(stepColumnClassName, "max-w-160")}>
        <span className={stepProgressClassName} />

        <span className="flex h-8.5 items-center sm:h-10">
          <span className={cn(SCENE_BAR, "h-6 w-56")} />
        </span>
        <span className="mt-2 mb-4.5 flex h-11.5 w-full items-center justify-center sm:mt-2.5 sm:mb-8 sm:h-6">
          <span className={cn(SCENE_BAR, "h-3.5 w-80 max-w-full")} />
        </span>

        <div className={cn(stepCardClassName, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1.75">
            <span className="flex h-5 items-center">
              <span className={cn(BAR, "h-3 w-16")} />
            </span>
            <span className="skeleton block h-11 w-full rounded-control-lg sm:h-14" />
            <span className="skeleton mt-2 block h-11 w-full rounded-control-lg sm:hidden" />
          </div>
          <span className="skeleton mt-1 block h-11 w-full rounded-control-lg sm:mx-auto sm:w-80" />
        </div>
      </div>
    </div>
  );
}
