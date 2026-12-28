import { sceneLogoClassName } from "../layouts/site-nav.constant";
import { LivingRangeBackdrop } from "../living-range/LivingRangeBackdrop";
import { LogoLockup } from "../LogoLockup";
import { OnboardingSetupSkeleton } from "./OnboardingSetupSkeleton";

export function OnboardingBootSkeleton() {
  return (
    <LivingRangeBackdrop step={null}>
      <div className="flex min-h-dvh shrink-0 flex-col">
        <div className="flex h-16 shrink-0 items-center px-4 sm:h-site-header sm:px-8">
          <span className={sceneLogoClassName}>
            <LogoLockup onScene />
          </span>
        </div>

        <OnboardingSetupSkeleton />
      </div>
    </LivingRangeBackdrop>
  );
}
