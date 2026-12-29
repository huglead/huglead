import { routes } from "@huglead/shared/constants";
import { cn, Link } from "@huglead/ui";
import type { ReactNode } from "react";
import { LivingRangeBackdrop } from "../living-range/LivingRangeBackdrop";
import type { SceneStep } from "../living-range/steps";
import { LogoLockup } from "../LogoLockup";
import { SharedLogo } from "./SharedLogo";
import { HOME_LINK_LABEL, sceneLogoLinkClassName } from "./site-nav.constant";

interface CardPageFrameProps {
  children: ReactNode;
  className?: string;
  step: SceneStep | null;
}

export function CardPageFrame({ children, className, step }: Readonly<CardPageFrameProps>) {
  return (
    <LivingRangeBackdrop step={step}>
      <main className="relative flex min-h-dvh shrink-0 flex-col overflow-x-clip">
        <div className="relative flex h-16 shrink-0 items-center px-4 sm:h-20 sm:px-8">
          <SharedLogo>
            <Link
              aria-label={HOME_LINK_LABEL}
              className={sceneLogoLinkClassName}
              href={routes.home}
            >
              <LogoLockup onScene />
            </Link>
          </SharedLogo>
        </div>

        <div
          className={cn(
            "relative flex flex-1 flex-col items-center px-4 pt-4",
            "pb-[calc(1.5rem+var(--consent-height,0px))]",
            "sm:justify-center sm:px-6 sm:pt-0 sm:pb-[calc(5rem+var(--consent-height,0px))] lg:pb-20",
          )}
        >
          <div
            className={cn(
              "w-full max-w-106 rounded-auth-phone bg-bg px-5.5 pt-6.5 pb-7 shadow-panel to-auth-card",
              "sm:rounded-auth sm:px-8 sm:pt-7.5 sm:pb-8 sm:shadow-popover",
              className,
            )}
          >
            {children}
          </div>
        </div>
      </main>
    </LivingRangeBackdrop>
  );
}
